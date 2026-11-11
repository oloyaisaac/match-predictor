'use strict';
const API='https://footballcharts-backend.onrender.com/api/v1';
const patterns={league:/^[a-z0-9-]{1,48}$/,season:/^\d{4}(?:-\d{4})?$/};
module.exports=async function handler(req,res){
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'GET requests only.'});}
  const {action,league,season}=req.query||{};let path;
  if(action==='leagues')path='/leagues/';
  else if(['fixtures','results'].includes(action)&&typeof league==='string'&&patterns.league.test(league)){
    if(season&&!(typeof season==='string'&&patterns.season.test(season)))return res.status(400).json({error:'Invalid season.'});
    path=`/leagues/${encodeURIComponent(league)}/${action}/`;
  }else return res.status(400).json({error:'Use action=leagues, or action=fixtures/results with a valid league key.'});
  const upstream=new URL(API+path);if(season)upstream.searchParams.set('season',season);
  res.setHeader('Cache-Control','s-maxage=60, stale-while-revalidate=300');res.setHeader('X-Content-Type-Options','nosniff');
  try{const response=await fetch(upstream,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(12000)});const text=await response.text();if(!response.ok)return res.status(response.status).json({error:`Football Charts upstream returned ${response.status}.`});let data;try{data=JSON.parse(text)}catch{return res.status(502).json({error:'Football Charts returned invalid JSON.'});}return res.status(200).json(data);}catch{return res.status(502).json({error:'Football Charts could not be reached. Please retry shortly.'});}
};
