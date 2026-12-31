/* Deploy as owner; only a valid signed request can deliver to the fixed inbox.
 * Set CONTACT_RELAY_SECRET under Project Settings > Script properties. */
function doPost(e) {
  var status = function(ok){ return ContentService.createTextOutput(JSON.stringify({ok:ok})).setMimeType(ContentService.MimeType.JSON); };
  try {
    var raw=e && e.postData && e.postData.contents;
    if(typeof raw!=='string'||raw.length>40000)return status(false);
    var envelope=JSON.parse(raw), payload=envelope.payload, sig=envelope.signature;
    if(typeof payload!=='string'||typeof sig!=='string'||!/^[0-9a-f]{64}$/.test(sig))return status(false);
    var secret=PropertiesService.getScriptProperties().getProperty('CONTACT_RELAY_SECRET');
    if(!secret||secret.length<32)return status(false);
    var expected=Utilities.computeHmacSha256Signature(payload,secret,Utilities.Charset.UTF_8).map(function(b){return ((b+256)%256).toString(16).padStart(2,'0');}).join('');
    var difference=0;for(var i=0;i<64;i++)difference|=expected.charCodeAt(i)^sig.charCodeAt(i);
    if(difference!==0)return status(false);
    var d=JSON.parse(payload);
    if(!Number.isFinite(d.at)||Math.abs(Date.now()-d.at)>300000||typeof d.id!=='string'||!/^[a-f0-9-]{36}$/.test(d.id))return status(false);
    if(typeof d.name!=='string'||!d.name.trim()||d.name.length>100||/[\r\n]/.test(d.name)||
       typeof d.email!=='string'||d.email.length>254||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(d.email)||
       typeof d.message!=='string'||!d.message.trim()||d.message.length>5000||
       ['project','business','collaboration','other'].indexOf(d.category)<0)return status(false);
    var lock=LockService.getScriptLock();lock.waitLock(5000);
    try{
      var cache=CacheService.getScriptCache();
      if(cache.get(d.id)||MailApp.getRemainingDailyQuota()<1)return status(false);
      cache.put(d.id,'1',600);
    }finally{lock.releaseLock();}
    MailApp.sendEmail('yukiorita0911.official@gmail.com','[Portfolio] '+d.category,
      'Name: '+d.name+'\nEmail: '+d.email+'\nCategory: '+d.category+'\n\n'+d.message,{name:'Portfolio contact',replyTo:d.email});
    return status(true);
  } catch (_) {return status(false);}
}
