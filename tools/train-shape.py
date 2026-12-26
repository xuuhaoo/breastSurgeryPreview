"""Build the local PCA + neural implicit surface from synthetic geometry only."""
import json
import math
from pathlib import Path

import torch
from torch import nn

# A closed local surface in normalized coordinates, before fitting it to the
# thorax. Controls are ordered as pole balance, roundness, outward bias and
# lower length. The front hemisphere maps to a single breast, x points out.
def envelope(d, controls):
    x, y, z = d.unbind(-1)
    pole, rounded, lateral, length = controls.unbind(-1)
    # Shift the widest horizontal section with the vertical distribution.
    waist = y - .32 * pole * z
    width = 1 + .18 * rounded - .14 * waist * pole
    spread = .26 * lateral * x * z * width
    balance = .30 * pole * y * z
    shoulder = .16 * rounded * (.86 - 1.38 * z.square())
    return_arc = .27 * length * torch.relu(-y).square() * (1 - .24 * pole)
    return 1 + .38 * torch.tanh((balance + spread + shoulder + return_arc) / .38)


def harmonics(d):
    x, y, z = d.unbind(-1)
    return torch.stack([torch.ones_like(x), x, y, z, x*z, y*z, z*z, y*y, y**3], -1)


def fit_pca():
    # Sample all shapes along the same rays. PCA on radii is equivalent to
    # PCA on the corresponding xyz points because each ray has unit length.
    controls = torch.rand(2048, 4) * 2 - 1
    i = torch.arange(768) + .5
    z = 1 - 2 * i / len(i)
    a = math.pi * (3 - math.sqrt(5)) * i
    r = (1 - z*z).sqrt()
    rays = torch.stack([r * a.cos(), r * a.sin(), z], -1)
    radii = envelope(rays, controls[:, None])
    centered = radii - radii.mean(0)
    _, s, axes = torch.linalg.svd(centered, full_matrices=False)
    # Regress changes relative to neutral, so the PCA mean cancels out.
    # Normalize the scores for the network and use a polynomial basis to
    # interpolate each spatial mode continuously between corresponding rays.
    modes = axes[:4] * (s[:4] / math.sqrt(len(controls) - 1))[:, None]
    scores = centered @ torch.linalg.pinv(modes)
    mapping = torch.linalg.lstsq(controls, scores).solution.T
    basis = torch.linalg.lstsq(harmonics(rays), modes.T).solution.T
    print(f'PCA variance (synthetic): {s[:4].square().sum()/s.square().sum():.3%}')
    return mapping, basis


def residual(point, code):
    # The dot product enforces a zero correction for the neutral code.
    return .05 * (network(torch.cat([point, code], -1)) * code).sum(-1)


def samples(n):
    controls = torch.rand(n, 4) * 2 - 1
    controls[:n//4] = controls[:n//4].sign()
    d = nn.functional.normalize(torch.randn(n, 3), dim=1)
    d[:, 2] = d[:, 2].abs()
    return d, controls


def train():
    optimizer = torch.optim.Adam(network.parameters(), lr=.005)
    steps = 6000
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, steps, eta_min=.00015)
    for step in range(steps):
        d, controls = samples(768)
        code = controls @ mapping.T
        # Normal of the procedural surface at the zero level, including
        # tangential derivatives of the radius. Supervise a narrow band on
        # either side, plus an exact surface sample for half the batch.
        radius = envelope(d, controls)
        point = (d * radius[:, None]).requires_grad_()
        field = point.norm(dim=1) - envelope(nn.functional.normalize(point), controls)
        normal = nn.functional.normalize(torch.autograd.grad(field.sum(), point)[0])
        offset = .08 * (torch.rand(len(d)) * 2 - 1)
        offset[::2] = 0
        q = (point.detach() + offset[:, None] * normal).requires_grad_()
        mode = harmonics(nn.functional.normalize(q)) @ basis.T
        sdf = q.norm(dim=1) - 1 - (mode * code).sum(-1) - residual(q, code)
        gradient = torch.autograd.grad(sdf.sum(), q, create_graph=True)[0]
        loss = (sdf - offset).square().mean() + .008 * (gradient - normal).square().sum(1).mean()
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
        schedule.step()
        if step % 1000 == 0:
            print(f'{step}  loss {loss.item():.7f}', flush=True)


@torch.no_grad()
def validate():
    # Evaluate the same two fixed-point iterations used on the web.
    rays, controls = samples(32768)
    code = controls @ mapping.T
    target = envelope(rays, controls)
    base = 1 + ((harmonics(rays) @ basis.T) * code).sum(-1)
    radius = base
    for _ in range(2):
        radius = base + residual(rays * radius[:, None], code)
    before, after = (base - target).abs().mean(), (radius - target).abs().mean()
    print(f'Held-out synthetic radial MAE (unit radius): PCA {before:.6f}, refined {after:.6f}')
    if not (after < .6 * before and radius.min() > .5 and radius.max() < 1.5):
        raise ValueError('Failed synthetic surface check')


if __name__ == '__main__':
    torch.set_num_threads(1)
    torch.manual_seed(271828)
    mapping, basis = fit_pca()
    network = nn.Sequential(nn.Linear(7, 24), nn.Tanh(), nn.Linear(24, 24), nn.Tanh(), nn.Linear(24, 4))
    train()
    validate()

    def pack(matrix):
        return [[round(x, 7) for x in row] for row in matrix.tolist()]

    layers = [pack(torch.cat([layer.weight, layer.bias[:, None]], dim=1))
              for layer in network if isinstance(layer, nn.Linear)]
    data = {'mapping': pack(mapping), 'basis': pack(basis), 'layers': layers}
    path = Path(__file__).resolve().parents[1] / 'assets' / 'model' / 'shape.js'
    path.write_text('// Generated from synthetic surfaces by tools/train-shape.py\n'
                    'const shapeModel=' + json.dumps(data, separators=(',', ':')) + ';\n')
