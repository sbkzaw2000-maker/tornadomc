(() => {
 const API='https://tornadomc.onrender.com/api';
 let csrf='';
 const $=id=>document.getElementById(id);
 async function init(){
  try{const r=await fetch(API+'/auth/session',{credentials:'include'});const d=await r.json();csrf=d.csrfToken||'';await load();}
  catch(e){$('site-content-admin-status').textContent='Nie udało się połączyć z API.';}
 }
 async function request(url,opts={}){const r=await fetch(API+url,{credentials:'include',...opts,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,...(opts.headers||{})}});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Błąd API');return d;}
 async function load(){
  const [events,challenges]=await Promise.all([request('/site-content/events'),request('/site-content/challenges')]);
  const all=[...events,...challenges].sort((a,b)=>b.created_at-a.created_at);
  if(!all.length){$('site-content-admin-list').textContent='Brak wpisów.';return;}
  const table=document.createElement('table');table.innerHTML='<thead><tr><th>Typ</th><th>Tytuł</th><th>Akcje</th></tr></thead>';
  const body=document.createElement('tbody');
  all.forEach(item=>{const tr=document.createElement('tr');const type=item.type==='events'?'Event':'Challenge';const td1=document.createElement('td');td1.textContent=type;const td2=document.createElement('td');td2.textContent=item.title;const td3=document.createElement('td');const edit=document.createElement('button');edit.className='tc-button';edit.textContent='Edytuj';edit.onclick=()=>fill(item);const del=document.createElement('button');del.className='tc-button tc-danger';del.textContent='Usuń';del.onclick=async()=>{if(!confirm('Usunąć ten wpis?'))return;try{await request('/site-content/'+item.type+'/'+item.id,{method:'DELETE'});await load();}catch(e){$('site-content-admin-status').textContent=e.message;}};td3.append(edit,del);tr.append(td1,td2,td3);body.append(tr);});
  table.append(body);$('site-content-admin-list').replaceChildren(table);
 }
 function fill(item){const form=$(item.type==='events'?'site-event-form':'site-challenge-form');form.elements.id.value=item.id;form.elements.title.value=item.title;form.elements.description.value=item.description;form.elements.reward.value=item.reward||'';if(form.elements.eventDate)form.elements.eventDate.value=item.event_date?new Date(item.event_date).toISOString().slice(0,16):'';if(form.elements.status)form.elements.status.value=item.status||'Nadchodzący';form.scrollIntoView({behavior:'smooth',block:'center'});}
 function bind(id,type){const form=$(id);form.addEventListener('submit',async e=>{e.preventDefault();const data=Object.fromEntries(new FormData(form));const idValue=data.id;delete data.id;try{await request('/site-content/'+type+(idValue?'/'+idValue:''),{method:idValue?'PUT':'POST',body:JSON.stringify(data)});form.reset();form.elements.id.value='';$('site-content-admin-status').textContent='Zapisano. Zmiany są już dostępne na stronie głównej.';await load();}catch(err){$('site-content-admin-status').textContent=err.message;}});}
 document.addEventListener('DOMContentLoaded',()=>{
  bind('site-event-form','events');
  bind('site-challenge-form','challenges');
  document.querySelectorAll('[data-reset-form]').forEach(button=>{
   button.addEventListener('click',()=>{
    const form=$(button.dataset.resetForm);
    if(form){form.reset();form.elements.id.value='';}
   });
  });
  const reload=$('site-content-reload');
  if(reload) reload.addEventListener('click',async()=>{
   const status=$('site-content-admin-status');
   reload.disabled=true;
   if(status) status.textContent='Odświeżanie listy…';
   try{await load();if(status)status.textContent='Lista została odświeżona.';}
   catch(error){if(status)status.textContent=error.message||'Nie udało się odświeżyć listy.';}
   finally{reload.disabled=false;}
  });
  init();
 });
})();