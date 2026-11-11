# BizFlow Uganda — Inbox & Booking Autopilot
White-label system for Kampala Salons | 50k UGX setup + 100k UGX/month

Owner: isaacvendeta1@gmail.com | Brand: BizFlow Uganda | No Arena branding anywhere

## Live Links
- **Website (deploy this folder to Vercel):** `bizflow-uganda` → https://bizflow-uganda.vercel.app (after deploy)
- **Preview (running now):** port 8000 in sandbox — http://localhost:8000
- **Sheets Tracker:** https://docs.google.com/spreadsheets/d/1cGhRGRYW5RZFXizfxGX03kUb7WqZWLzpqREUQ_ul5Q4
- **Proposal Doc:** https://docs.google.com/document/d/1ytlbGYf7bxUHqFXTQyZuzr0aPBalMMgpAOSOliPB6FI
- **Outreach Scripts:** https://docs.google.com/document/d/1wYNkt7u8S3RKCqibnTILzlniTIsTOLuwdQXnPmgPdZE
- **Drive Folder:** https://drive.google.com/drive/folders/1aSnqMydm8-of7eT01ioyGgRTRhmZR7KT
- **Demo Calendar:** f06192213bf96a2d26872af67ec8f3b786a7ecf6da9eb1e4f44a3dba37339240@group.calendar.google.com (3 demo events on 12-13 Nov 2026)

## Deploy to Vercel (30 seconds, fixes connector limitation)
Vercel API requires projectSettings on first deploy — the API connector can't send it, so do this manual 1-click:

1. Go to https://vercel.com/new → Import **Not** from Git, choose **“Browse”** → Drag the `bizflow-uganda` folder (or zip it)
2. Project Name: `bizflow-uganda` Team: isaacvendeta1-3089's projects → Deploy → You get `bizflow-uganda.vercel.app`
3. Or faster: `npx vercel --prod` inside `bizflow-uganda` folder (login with isaacvendeta1@gmail.com)
4. Add custom domain later: Vercel Dashboard → bizflow-uganda → Settings → Domains → add `bizflow.ug` (buy from GoDaddy/Namecheap ~80k UGX/yr)

Project already created in your team: `prj_e41WPHM6PSuutx3Q8OWHWEKvAv5z` (bizflow-uganda)

## Connect Booking → Sheets → Gmail Automation
1. **Booking Form:** Currently opens WhatsApp + mailto. To auto-save: Create Google Apps Script Web App:
   - In Sheets → Extensions → Apps Script → paste `apps-script.gs` (see file in this folder)
   - Deploy as Web App (Anyone with link) → copy URL → replace `YOUR_APPS_SCRIPT_WEBAPP_URL` in index.html
   - Form will then POST {name, phone, service, preferredDay} → adds row to Leads Tracker + creates Calendar event + sends Gmail confirmation via your account.

2. **Gmail Labels:** Already created in your Gmail:
   - BizFlow/Leads, BizFlow/Booked, BizFlow/FollowUp
   Use Filters: `from:(instagram OR whatsapp) OR subject:inquiry` → Apply label BizFlow/Leads

3. **Calendar:** Demo calendar created with 3 events. Share it with clients via “Add calendar” → share with their email (Writer access) so they see bookings.

## Daily Routine to Get First Client (7 Days)
- 9am: Send 5 WhatsApps (use Outreach Log, Script 1)
- 3pm: Follow up yesterday's 5 (Script 3)
- 7pm: Update Sheets (Date Contacted, Response)
- Goal: 10/day → 3 demos/week → 1-2 closed = 200-300k UGX recurring

Start with: Salon Iremia (5.0, Bukoto) and Zziwa Hair Studio — they have real emails.

## White-Label Guarantee
- All client emails from YOUR Gmail (isaacvendeta1@gmail.com → later client’s Gmail)
- Dashboard on YOUR domain (bizflow-uganda.vercel.app → bizflow.ug)
- Sheets/Drive in YOUR Drive, Calendar in YOUR account
- Zero mention of Arena, Vercel internals, or Supabase — client sees only BizFlow Uganda

## Pricing to Quote
- Setup: 50,000 UGX once
- Monthly: 100,000 UGX
- Pay: MTN MoMo / Airtel Money
- Guarantee: 14 days — 3 extra bookings or refund setup

Questions? Reply in this branch.
