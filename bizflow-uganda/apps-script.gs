// BizFlow Uganda — Apps Script for Sheets → Calendar → Gmail auto-reply
// In your Sheets: Extensions → Apps Script → Paste this → Deploy as Web App (Execute as you, Who has access: Anyone)
// Replace SHEET_ID and CALENDAR_ID below.

const SHEET_ID = '1cGhRGRYW5RZFXizfxGX03kUb7WqZWLzpqREUQ_ul5Q4';
const CALENDAR_ID = 'f06192213bf96a2d26872af67ec8f3b786a7ecf6da9eb1e4f44a3dba37339240@group.calendar.google.com'; // or client's primary calendar
const SHEET_NAME_LEADS = 'Leads Tracker';

function doPost(e) {
  const data = JSON.parse(e.postData.contents);
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheet = ss.getSheetByName(SHEET_NAME_LEADS);
  const now = new Date();
  
  // 1. Add row to Leads Tracker
  sheet.appendRow([
    Utilities.formatDate(now, 'Africa/Kampala', 'yyyy-MM-dd'),
    data.name || '',
    data.phone || '',
    data.service || '',
    data.source || 'Website Booking',
    'New',
    Utilities.formatDate(new Date(now.getTime() + 2*24*60*60*1000), 'Africa/Kampala', 'yyyy-MM-dd'),
    '', // Value UGX - staff fills
    'Auto-reply sent'
  ]);
  
  // 2. Create Calendar hold (optional - use data.preferredDay)
  // const cal = CalendarApp.getCalendarById(CALENDAR_ID);
  // cal.createEvent('Lead: ' + data.name + ' - ' + data.service, new Date(), new Date(new Date().getTime()+ 60*60*1000), {description: 'Phone: '+data.phone});
  
  // 3. Send auto-reply from YOUR Gmail (white-label)
  const subject = 'Thanks for contacting ' + (data.salonName || 'us') + ' - Book here';
  const body = `Hi ${data.name},\n\nThanks for reaching out! We received your request for ${data.service}.\n\nWant to lock a time? Book instantly here: https://bizflow-uganda.vercel.app#book\n\nWe reply in <2 mins during work hours (8am-8pm Mon-Sat).\n\n— Team ${data.salonName || 'BizFlow Salon'}\nReply STOP to opt out.`;
  // GmailApp.sendEmail(data.email || data.phone, subject, body); // if you have email
  
  return ContentService.createTextOutput(JSON.stringify({ok:true})).setMimeType(ContentService.MimeType.JSON);
}

function autoReplyOnGmail() {
  // Run every 5 mins via trigger: Gmail inquiries labeled BizFlow/Leads → auto-reply + Sheets
  const label = GmailApp.getUserLabelByName('BizFlow/Leads');
  if (!label) return;
  const threads = label.getThreads(0,10);
  threads.forEach(thread => {
    const msg = thread.getMessages()[0];
    if (msg.isUnread()) {
      // Add to sheet + reply
      const from = msg.getFrom();
      const subj = msg.getSubject();
      const ss = SpreadsheetApp.openById(SHEET_ID);
      ss.getSheetByName(SHEET_NAME_LEADS).appendRow([
        Utilities.formatDate(new Date(), 'Africa/Kampala', 'yyyy-MM-dd'),
        from, '', subj, 'Gmail', 'New', '', '', 'Auto-replied'
      ]);
      msg.reply(`Hi, thanks for contacting us! We do reply in <2 mins — book here: https://bizflow-uganda.vercel.app#book — BizFlow Team\nReply STOP to opt out.`, {htmlBody: ''});
      thread.markRead();
      thread.addLabel(GmailApp.getUserLabelByName('BizFlow/Booked'));
    }
  });
}
