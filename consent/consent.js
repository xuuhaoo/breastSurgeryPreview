'use strict';

// The editor and both stand-alone reports await this same decision. Keep the
// workspace hidden and inert even if a browser dismisses the native dialog.
const siteConsent=(async()=>{
  const workspace=document.getElementById('workspace');
  const gate=document.createElement('div');
  gate.id='consentGate';
  gate.innerHTML=`
    <div id="consentHold" hidden>
      <strong>隆乳效果预估</strong>
      <p>阅读并同意免责声明后，才能使用本工具。</p>
      <button type="button" id="readDisclaimer">重新阅读免责声明</button>
    </div>
    <dialog id="disclaimerDialog" closedby="none" aria-labelledby="disclaimerTitle"
            aria-describedby="disclaimerText consentHint">
      <div class="notice-brand">
        <svg viewBox="0 0 36 38" width="24" height="26" aria-hidden="true">
          <path d="M18 2 33 10.5v17L18 36 3 27.5v-17z M3 10.5l15 8.6 15-8.6M18 19v17M3 27.5 18 2l15 25.5M3 27.5h30"/>
        </svg>
        隆乳效果预估
      </div>
      <h2 id="disclaimerTitle" tabindex="-1" autofocus>免责声明</h2>
      <div id="disclaimerText">
        <p>本工具仅用于预览隆乳后可能呈现的外观。预览图、围度变化及其他预估数据均由算法根据输入参数计算得出。</p>
        <p>预估结果不代表医学上可以实现，也不保证实际术后效果。手术可行性、假体选择及预期效果，<strong>均以医生的专业评估为准。</strong></p>
      </div>
      <p id="consentHint">确认记录仅保存在此浏览器。声明未变更且记录仍在时，不会重复提示。</p>
      <div class="notice-actions">
        <button type="button" id="declineDisclaimer">暂不使用</button>
        <button type="button" id="acceptDisclaimer">我已知晓并同意</button>
      </div>
    </dialog>`;
  const get=id=>gate.querySelector('#'+id);
  const dialog=get('disclaimerDialog'),hold=get('consentHold'),read=get('readDisclaimer');
  const agree=get('acceptDisclaimer'),decline=get('declineDisclaimer');
  // Use the actual wording as the version. A restyle or model release
  // should not invalidate the acknowledgement. No plan data is stored.
  const version=Array.from(get('disclaimerText').children,p=>p.textContent.trim()).join('\n\n');
  const localOnly='浏览器无法保存确认记录。本次确认仅对当前页面有效。';

  function record(write=false) {
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open('BreastEnhanceStudio-consent',1);
      let done=false;
      const timer=setTimeout(failed,3500);
      function failed() {
        done=true;
        clearTimeout(timer);
        reject(new Error('无法访问本地确认记录'));
      }
      request.onerror=request.onblocked=failed;
      request.onupgradeneeded=()=>request.result.createObjectStore('notices');
      request.onsuccess=()=>{
        const db=request.result;
        try {
          if (done) return;
          const tx=db.transaction('notices',write?'readwrite':'readonly');
          const store=tx.objectStore('notices');
          const op=write?store.put({version,acceptedAt:Date.now()},'disclaimer'):store.get('disclaimer');
          tx.onabort=failed;
          tx.oncomplete=()=>{
            clearTimeout(timer);
            resolve(op.result);
          };
        } catch { failed(); }
        finally { db.close(); }
      };
    });
  }

  let saved;
  try { saved=await record(); }
  catch { get('consentHint').textContent=localOnly; }
  if (saved?.version!==version || !Number.isFinite(saved?.acceptedAt) || saved.acceptedAt<=0) {
    document.body.append(gate);
    await new Promise(resolve=>{
      let accepted=false;
      const show=()=>{
        hold.hidden=true;
        dialog.showModal();
        dialog.scrollTop=0;
      };
      // Older browsers ignore closedby. A dismissal is never acceptance.
      dialog.addEventListener('cancel',event=>event.preventDefault());
      dialog.addEventListener('close',()=>{
        if (accepted || dialog.open) return;
        hold.hidden=false;
        read.focus();
      });
      read.onclick=show;
      decline.onclick=()=>dialog.close();
      agree.onclick=async()=>{
        agree.disabled=decline.disabled=true;
        try { await record(true); }
        catch {
          const note=document.createElement('div');
          note.id='consentStorageNotice';
          note.setAttribute('role','status');
          note.textContent=localOnly;
          document.body.append(note);
          setTimeout(()=>note.remove(),6500);
        }
        accepted=true;
        dialog.close();
        resolve();
      };
      show();
    });
    gate.remove();
  }
  workspace.inert=false;
  workspace.hidden=false;
})();
