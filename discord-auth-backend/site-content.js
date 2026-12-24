'use strict';
const { rateLimit } = require('express-rate-limit');

async function initializeSiteContent(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_content (
      id BIGSERIAL PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('events','challenges')),
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      reward TEXT,
      event_date BIGINT,
      status TEXT NOT NULL DEFAULT 'Nadchodzący',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS site_content_type_created ON site_content(type, created_at DESC);
  `);
}

function attachSiteContentRoutes(app, {pool, guildId, adminRoleId, botToken}) {
  const writeLimit = rateLimit({windowMs: 60*1000, limit: 30, standardHeaders:'draft-8', legacyHeaders:false});
  // Publiczny typ „changelog” korzysta ze starej kolumny „challenges”,
  // żeby zachować istniejącą tabelę Neon bez kasowania danych.
  const storageType = (type) => type === 'changelog' ? 'challenges' : type;
  async function requireAdmin(req,res,next) {
    try {
      if (!req.authSession || !req.authSession.user_id) return res.status(401).json({error:'Zaloguj się.'});
      const user = await pool.query('SELECT discord_id FROM users WHERE id=$1',[req.authSession.user_id]);
      const discordId = user.rows[0] && user.rows[0].discord_id;
      if (!discordId) return res.status(403).json({error:'Połącz konto Discord.'});
      const response = await fetch('https://discord.com/api/v10/guilds/'+guildId+'/members/'+discordId,{headers:{Authorization:'Bot '+botToken}});
      if (!response.ok) return res.status(403).json({error:'Nie można potwierdzić roli administratora.'});
      const member = await response.json();
      if (!(member.roles || []).includes(adminRoleId)) return res.status(403).json({error:'Brak uprawnień administratora.'});
      next();
    } catch(error) { next(error); }
  }
  function csrf(req,res,next) {
    const a=Buffer.from(String(req.get('x-csrf-token')||'')), b=Buffer.from(String(req.authSession && req.authSession.csrf_token||''));
    if(req.get('origin') !== process.env.FRONTEND_ORIGIN || a.length!==b.length || !a.length || !require('node:crypto').timingSafeEqual(a,b)) return res.status(403).json({error:'Nieprawidłowy token CSRF.'});
    next();
  }
  app.get('/api/site-content/:type', async(req,res,next)=>{
    try {
      const type = storageType(req.params.type);
      if(!['events','challenges'].includes(type)) return res.status(404).json({error:'Nie znaleziono.'});
      const result=await pool.query('SELECT id,type,title,description,reward,event_date,status,created_at FROM site_content WHERE type=$1 ORDER BY CASE WHEN event_date IS NULL THEN created_at ELSE event_date END DESC, id DESC',[type]);
      res.setHeader('Cache-Control','no-store'); res.json(result.rows.map(x=>({...x,type:req.params.type,id:String(x.id),created_at:Number(x.created_at),event_date:x.event_date===null?null:Number(x.event_date)})));
    } catch(e){next(e);}
  });
  app.post('/api/site-content/:type',writeLimit,requireAdmin,csrf,async(req,res,next)=>{
    try {
      const type=storageType(req.params.type);
      if(!['events','challenges'].includes(type)) return res.status(404).json({error:'Nie znaleziono.'});
      const title=String(req.body.title||'').trim(), description=String(req.body.description||'').trim(), reward=String(req.body.reward||'').trim().slice(0,300);
      const eventDate=req.body.eventDate ? Date.parse(req.body.eventDate) : null;
      const status=String(req.body.status||'Nadchodzący').slice(0,40);
      if(title.length<3||title.length>100||description.length<3||description.length>3000) return res.status(400).json({error:'Tytuł (3–100 znaków) i opis (3–3000 znaków) są wymagane.'});
      if(req.body.eventDate && !Number.isFinite(eventDate)) return res.status(400).json({error:'Nieprawidłowa data eventu.'});
      const result=await pool.query('INSERT INTO site_content(type,title,description,reward,event_date,status,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$7) RETURNING id',[type,title,description,reward||null,eventDate,status,Date.now()]);
      res.status(201).json({ok:true,id:String(result.rows[0].id)});
    }catch(e){next(e);}
  });
  app.put('/api/site-content/:type/:id',writeLimit,requireAdmin,csrf,async(req,res,next)=>{
    try {
      const type=storageType(req.params.type), id=Number(req.params.id);
      if(!['events','challenges'].includes(type)||!Number.isSafeInteger(id)||id<1) return res.status(400).json({error:'Nieprawidłowy wpis.'});
      const title=String(req.body.title||'').trim(), description=String(req.body.description||'').trim(), reward=String(req.body.reward||'').trim().slice(0,300);
      const eventDate=req.body.eventDate ? Date.parse(req.body.eventDate) : null, status=String(req.body.status||'Nadchodzący').slice(0,40);
      if(title.length<3||title.length>100||description.length<3||description.length>3000||(req.body.eventDate&&!Number.isFinite(eventDate))) return res.status(400).json({error:'Sprawdź tytuł, opis i datę.'});
      const result=await pool.query('UPDATE site_content SET title=$1,description=$2,reward=$3,event_date=$4,status=$5,updated_at=$6 WHERE id=$7 AND type=$8 RETURNING id',[title,description,reward||null,eventDate,status,Date.now(),id,type]);
      if(!result.rowCount) return res.status(404).json({error:'Nie znaleziono wpisu.'});
      res.json({ok:true});
    }catch(e){next(e);}
  });
  app.delete('/api/site-content/:type/:id',writeLimit,requireAdmin,csrf,async(req,res,next)=>{
    try {
      const id=Number(req.params.id), type=storageType(req.params.type);
      if(!['events','challenges'].includes(type)||!Number.isSafeInteger(id)||id<1) return res.status(400).json({error:'Nieprawidłowy wpis.'});
      const result=await pool.query('DELETE FROM site_content WHERE id=$1 AND type=$2',[id,type]);
      if(!result.rowCount) return res.status(404).json({error:'Nie znaleziono wpisu.'});
      res.json({ok:true});
    }catch(e){next(e);}
  });
}
module.exports={initializeSiteContent,attachSiteContentRoutes};
