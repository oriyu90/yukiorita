(() => {
  const form=document.querySelector('#contact-form'); if(!form)return;
  const status=document.querySelector('#contact-status');
  const send=form.querySelector('button[type=submit]');
  const messages={
    ja:{loading:'送信準備中…',unavailable:'現在フォームで送信できません。時間をおいてお試しください。',verify:'認証が完了していません。もう一度お試しください。',sending:'送信中…',ok:'受け付けました。ありがとうございます。',limit:'本日の送信上限（10回）に達しました。日本時間の明日0時以降にお試しください。',error:'送信できませんでした。内容は保持しています。もう一度お試しください。'},
    en:{loading:'Preparing…',unavailable:'The form is temporarily unavailable. Please try again later.',verify:'Please complete verification and try again.',sending:'Sending…',ok:'Your message has been accepted. Thank you.',limit:'The daily limit (10) has been reached. Please try again after midnight Japan time.',error:'Sending failed. Your message is preserved. Please try again.'},
    zh:{loading:'正在准备…',unavailable:'表单暂时无法使用，请稍后重试。',verify:'请完成验证后重试。',sending:'发送中…',ok:'已受理您的留言，谢谢。',limit:'已达到每日10次上限，请在日本时间次日零点后重试。',error:'发送失败，内容已保留，请重试。'},
    pt:{loading:'Preparando…',unavailable:'O formulário está temporariamente indisponível. Tente novamente mais tarde.',verify:'Conclua a verificação e tente novamente.',sending:'Enviando…',ok:'Sua mensagem foi recebida. Obrigado.',limit:'Limite diário de 10 atingido. Tente novamente após a meia-noite no Japão.',error:'Falha ao enviar. Sua mensagem foi mantida. Tente novamente.'}
  };
  const s=messages[document.documentElement.dataset.siteLanguage]||messages.ja;
  let token='',widget=null,busy=false;
  const show=(key)=>{status.textContent=s[key]};
  const enable=()=>{send.disabled=busy||!token};
  show('loading');
  async function setup(){
    try{
      const r=await fetch('/api/contact',{cache:'no-store'});const c=await r.json();
      if(!r.ok||!c.ready||!c.sitekey)throw Error('unavailable');
      await new Promise((resolve,reject)=>{const script=document.createElement('script'); script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.onload=resolve;script.onerror=reject;document.head.append(script)});
      widget=turnstile.render('#contact-turnstile',{sitekey:c.sitekey,action:'contact',theme:'auto',size:'flexible',callback:t=>{token=t;enable();if(!busy&&status.textContent===s.loading)status.textContent=''},'expired-callback':()=>{token='';enable()},'error-callback':()=>{token='';enable();show('verify')}});
      status.textContent='';
    }catch{show('unavailable')}
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(busy||!token){show('verify');return}
    busy=true;enable();show('sending');
    const f=new FormData(form);
    try{
      const r=await fetch('/api/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:f.get('name'),email:f.get('email'),category:f.get('category'),message:f.get('message'),website:f.get('website'),token})});
      const d=await r.json().catch(()=>({}));
      if(r.ok&&d.ok===true){form.reset();show('ok')}
      else if(r.status===429)show('limit');
      else if(d.error==='verification')show('verify');
      else show('error');
    }catch{show('error')}
    finally{busy=false;token='';if(widget!==null)turnstile.reset(widget);enable()}
  });
  setup();
})();
