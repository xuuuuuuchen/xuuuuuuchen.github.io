const form=document.querySelector('form'),status=document.querySelector('#status'),button=form.querySelector('button');
const passwordField=document.querySelector('#password'),nameField=document.querySelector('#displayName');
const visibilityLabel=document.createElement('label'),visibilityToggle=document.createElement('input');
visibilityToggle.type='checkbox';visibilityToggle.setAttribute('aria-controls',passwordField.id);
visibilityLabel.className='password-visibility';
visibilityLabel.append(visibilityToggle,document.createTextNode('Show password'));button.before(visibilityLabel);
visibilityToggle.addEventListener('change',()=>{passwordField.type=visibilityToggle.checked?'text':'password';});
const canStorePassword=typeof PasswordCredential==='function'&&Boolean(navigator.credentials?.store);
const rememberLabel=document.createElement('label'),rememberToggle=document.createElement('input');
rememberToggle.type='checkbox';rememberToggle.id='saveBrowserPassword';rememberToggle.autocomplete='off';
rememberLabel.className='password-visibility';rememberLabel.hidden=!canStorePassword;
rememberLabel.append(rememberToggle,document.createTextNode('Save with browser password manager'));button.before(rememberLabel);

async function decrypt(url,baseKey){
 const response=await fetch(url,{cache:'no-store'});if(!response.ok)throw new Error('The protected files could not be loaded.');
 const bytes=new Uint8Array(await response.arrayBuffer());if(new TextDecoder().decode(bytes.slice(0,4))!=='DGA1'||new DataView(bytes.buffer).getUint32(4)!==600000)throw new Error('Unsupported protected file.');
 const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:bytes.slice(8,24),iterations:600000,hash:'SHA-256'},baseKey,{name:'AES-GCM',length:256},false,['decrypt']);
 const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(24,36),additionalData:bytes.slice(0,36)},key,bytes.slice(36));
 return new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
async function unlock(baseKey,name,restoring=false,credential=null){
 button.disabled=true;form.hidden=restoring;status.textContent=restoring?'Restoring your session…':'Unlocking…';
 let worker;
 try{
  const base=new URL('./',location.href).href;
  const app=JSON.parse(new TextDecoder().decode(await decrypt(new URL('app.enc?v=R57',base),baseKey)));
  status.textContent='Loading the protected model…';
  const model=await decrypt(new URL('model.enc?v=R57',base),baseKey);
  worker=new Worker(new URL('worker.js?v=R57',base));
  const ready=new Promise((resolve,reject)=>{worker.addEventListener('message',e=>{if(e.data.type==='status')status.textContent=e.data.message;if(e.data.type==='ready')resolve();if(e.data.type==='error')reject(new Error(e.data.error));});worker.addEventListener('error',e=>reject(new Error(e.message)));});
  worker.postMessage({type:'init',base,model,files:app.files,metadata:app.metadata},[model]);
  await ready;
  if(!restoring)await DoseGuardSession.save(baseKey,name);
  if(!restoring&&credential){try{Promise.resolve(navigator.credentials.store(credential)).catch(()=>{});}catch(_){}}
  window.__DOSEGUARD_WORKER__=worker;
  document.open();document.write(app.html);document.close();passwordField.value='';window.scrollTo(0,0);
 }catch(error){
  worker?.terminate();button.disabled=false;form.hidden=false;
  if(error.name==='OperationError'){
   if(restoring)await DoseGuardSession.clear();
   status.textContent=restoring?'Please sign in again to unlock this version.':'The password is incorrect.';
  }else status.textContent=error.message;
 }
}
form.addEventListener('submit',async event=>{
 event.preventDefault();if(button.disabled)return;
 if(!nameField.value.trim()){nameField.setCustomValidity('Enter your name.');nameField.reportValidity();return;}
 let password=passwordField.value.trim();
 let credential=null;
 if(rememberToggle.checked&&canStorePassword){
  try{credential=new PasswordCredential({id:nameField.value.trim().slice(0,40),password:password.normalize('NFC'),name:nameField.value.trim().slice(0,40)});}catch(_){}
 }
 const baseKey=await crypto.subtle.importKey('raw',new TextEncoder().encode(password.normalize('NFC')),'PBKDF2',false,['deriveKey']);password='';
 await unlock(baseKey,nameField.value,false,credential);
});
nameField.addEventListener('input',()=>nameField.setCustomValidity(''));
form.hidden=true;
(async()=>{
 try{const session=await DoseGuardSession.get();if(session){nameField.value=session.name;await unlock(session.baseKey,session.name,true);return;}}
 catch(_){status.textContent='Your saved session is unavailable. Please sign in again.';}
 form.hidden=false;
})();
