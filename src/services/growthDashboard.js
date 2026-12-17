const env = require('../config/env');
const { fontFaceCss, fontPreloadLinks } = require('./fonts');

// Self-hosted Vazirmatn, same as the storefront. The report page is served under
// the same CSP, which no longer allows third-party font or style origins.
const fontLinks = `
  ${fontPreloadLinks()}
  <style>${fontFaceCss()}</style>`;

const baseStyles = `
  :root{color-scheme:light;--green:#087f5b;--green-dark:#066148;--green-soft:#e9f6f1;--ink:#17251f;--muted:#66766f;--line:#dce8e2;--surface:#fff;--canvas:#f6f9f7;--warning:#9a6700;--danger:#b42318;--shadow:0 12px 35px rgba(26,70,54,.08)}
  *{box-sizing:border-box}
  html{scroll-behavior:smooth}
  body{margin:0;background:var(--canvas);color:var(--ink);font-family:"Vazirmatn",Tahoma,sans-serif;line-height:1.75;overflow-x:hidden}
  button,input,select,textarea{font:inherit}
  button,a{ -webkit-tap-highlight-color:transparent}
  a{color:inherit;text-decoration:none}
  button{cursor:pointer}
  button:disabled{cursor:not-allowed;opacity:.58}
  :focus-visible{outline:3px solid rgba(8,127,91,.22);outline-offset:2px}
  .topbar{position:sticky;top:0;z-index:30;border-bottom:1px solid rgba(220,232,226,.9);background:rgba(255,255,255,.92);backdrop-filter:blur(14px)}
  .topbar-inner{width:min(1320px,calc(100% - 32px));min-height:68px;margin:auto;display:flex;align-items:center;justify-content:space-between;gap:18px}
  .brand{display:flex;align-items:center;gap:11px;color:var(--green-dark);font-weight:800}
  .brand-copy{display:grid;line-height:1.35}
  .brand-copy small{font-size:11px;color:var(--muted);font-weight:500}
  .top-links{display:flex;align-items:center;gap:8px}
  .link-btn,.btn{min-height:42px;border:1px solid var(--line);border-radius:12px;background:#fff;color:var(--ink);padding:8px 15px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;gap:7px;transition:.2s ease}
  .link-btn:hover,.btn:hover{border-color:#afcfc2;background:#f9fcfa;transform:translateY(-1px)}
  .btn-primary{border-color:var(--green);background:var(--green);color:#fff}
  .btn-primary:hover{background:var(--green-dark);border-color:var(--green-dark)}
  .page{width:min(1320px,calc(100% - 32px));margin:28px auto 60px}
  .intro{display:flex;align-items:flex-end;justify-content:space-between;gap:22px;margin-bottom:22px}
  .eyebrow{display:inline-flex;align-items:center;gap:7px;margin:0 0 7px;color:var(--green-dark);font-size:13px;font-weight:800}
  .eyebrow:before{content:"";width:7px;height:7px;border-radius:50%;background:var(--green)}
  h1,h2,h3,p{margin-top:0}
  h1{margin-bottom:8px;font-size:clamp(25px,4vw,40px);line-height:1.35;letter-spacing:-.6px}
  .lead{max-width:720px;margin-bottom:0;color:var(--muted);font-size:15px}
  .panel{min-width:0;border:1px solid var(--line);border-radius:18px;background:var(--surface);box-shadow:0 8px 28px rgba(26,70,54,.045)}
  .panel-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;padding:19px 20px 13px}
  .panel-head h2,.panel-head h3{margin:0;font-size:17px}
  .panel-head p{margin:3px 0 0;color:var(--muted);font-size:12px}
  .muted{color:var(--muted)}
  .empty{margin:14px 20px 20px;padding:24px;border:1px dashed #c7d9d1;border-radius:14px;background:#fbfdfc;color:var(--muted);text-align:center}
  .status{min-height:24px;color:var(--muted);font-size:12px}
  .toast{position:fixed;z-index:80;right:20px;bottom:20px;max-width:min(360px,calc(100% - 40px));padding:12px 16px;border-radius:12px;background:#173d30;color:#fff;box-shadow:var(--shadow);opacity:0;transform:translateY(12px);pointer-events:none;transition:.2s ease}
  .toast.show{opacity:1;transform:none}
  @media(max-width:700px){
    .topbar-inner,.page{width:min(100% - 24px,1320px)}
    .topbar-inner{min-height:62px}
    .brand-copy small{display:none}
    .top-links .hide-mobile{display:none}
    .link-btn,.btn{min-height:44px;padding-inline:12px}
    .page{margin-top:21px}
    .intro{display:block}
    .intro .btn{margin-top:14px}
    .panel{border-radius:15px}
    .panel-head{padding:16px 15px 11px}
  }`;

function shell({ title, current, body, script }) {
  const otherHref = current === 'analytics' ? '/utm-builder.html' : '/analytics.html';
  const otherLabel = current === 'analytics' ? 'ساخت لینک کمپین' : 'گزارش فروش';
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="color-scheme" content="light">
  <meta name="theme-color" content="#087f5b">
  <title>${title}</title>
  ${fontLinks}
  <style>${baseStyles}</style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="${env.adminPanelPath}" aria-label="بازگشت به پنل مدیریت">
        <span class="brand-copy">چویل<small>${current === 'analytics' ? 'گزارش فروش' : 'لینک‌ساز کمپین'}</small></span>
      </a>
      <nav class="top-links" aria-label="دسترسی‌های مدیریت">
        <a class="link-btn hide-mobile" href="${env.adminPanelPath}">پنل مدیریت</a>
        <a class="link-btn" href="${otherHref}">${otherLabel}</a>
      </nav>
    </div>
  </header>
  ${body}
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <script>${script}</script>
</body>
</html>`;
}

function renderGrowthDashboard() {
  const styles = `
    .toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:14px;margin-bottom:16px}
    .toolbar label{font-size:12px;font-weight:700;color:var(--muted)}
    .field{min-height:43px;border:1px solid var(--line);border-radius:11px;background:#fff;color:var(--ink);padding:8px 12px}
    .field:focus{border-color:var(--green)}
    .search{flex:1 1 220px;min-width:0}
    .refresh{margin-inline-start:auto}
    .summary-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px;margin-bottom:16px}
    .stat{min-width:0;padding:17px 16px}
    .stat-label{display:block;color:var(--muted);font-size:12px;font-weight:600}
    .stat-value{display:block;margin:6px 0 3px;font-size:clamp(18px,2vw,25px);font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .change{font-size:11px;color:var(--muted)}
    .change.up{color:var(--green-dark)}.change.down{color:var(--danger)}
    .dashboard-grid{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(300px,.65fr);gap:16px;margin-bottom:16px}
    .dashboard-grid.equal{grid-template-columns:repeat(2,minmax(0,1fr))}
    .funnel{display:grid;gap:12px;padding:8px 20px 22px}
    .funnel-row{display:grid;grid-template-columns:130px minmax(90px,1fr) 70px;align-items:center;gap:12px}
    .funnel-label{font-size:13px;font-weight:700}
    .track{height:10px;overflow:hidden;border-radius:999px;background:#edf3f0}
    .track span{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,var(--green),#43ad87)}
    .funnel-meta{text-align:left;font-size:12px;color:var(--muted)}
    .bars{display:flex;align-items:flex-end;gap:7px;min-height:215px;padding:12px 20px 18px;overflow-x:auto}
    .day{flex:1 0 38px;min-width:38px;height:180px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:7px}
    .day-bar{width:min(24px,70%);min-height:3px;border-radius:7px 7px 3px 3px;background:linear-gradient(180deg,#39a77f,var(--green))}
    .day-label{font-size:10px;color:var(--muted);white-space:nowrap}
    .rank-list{display:grid;gap:14px;padding:8px 20px 21px}
    .rank-row{display:grid;gap:6px}
    .rank-top{display:flex;justify-content:space-between;gap:10px;font-size:12px}
    .rank-name{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .rank-value{color:var(--muted)}
    .rank-line{height:7px;border-radius:999px;background:#edf3f0;overflow:hidden}
    .rank-line span{display:block;height:100%;border-radius:inherit;background:#55af8c}
    .table-wrap{overflow:auto;max-width:100%;padding:0 12px 13px}
    table{width:100%;min-width:680px;border-collapse:collapse;font-size:12px}
    th,td{padding:12px 10px;border-bottom:1px solid #edf2ef;text-align:right;white-space:nowrap}
    th{position:sticky;top:0;background:#f6faf8;color:#52635c;font-weight:800}
    tbody tr:hover{background:#fbfdfc}
    .campaign-name{max-width:190px;overflow:hidden;text-overflow:ellipsis;font-weight:700}
    .quality{display:grid;grid-template-columns:110px 1fr;gap:18px;align-items:center;padding:9px 20px 22px}
    .score{display:grid;place-items:center;width:104px;height:104px;border:9px solid #dff0e9;border-top-color:var(--green);border-radius:50%;font-size:23px;font-weight:800}
    .quality-list{display:grid;gap:8px;font-size:12px}
    .quality-list div{display:flex;justify-content:space-between;gap:12px;padding-bottom:7px;border-bottom:1px dashed var(--line)}
    .notes{display:grid;gap:9px;padding:6px 20px 20px}
    .note{padding:11px 12px;border-right:3px solid #92c9b3;border-radius:9px;background:#f7fbf9;font-size:12px}
    .report-guide{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;margin-bottom:16px;overflow:hidden;background:var(--line)}
    .report-guide div{padding:13px 15px;background:#fff}.report-guide b{display:block;font-size:12px}.report-guide span{color:var(--muted);font-size:11px}
    .experiment-list{display:grid;gap:12px;padding:5px 16px 18px}
    .experiment-card{padding:15px;border:1px solid var(--line);border-radius:14px;background:#fbfdfc}
    .experiment-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
    .experiment-card-head small{color:var(--muted)}
    .experiment-variants{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
    .experiment-variant{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;padding:11px;border-radius:11px;background:#fff;border:1px solid #e7efeb}
    .experiment-variant i{grid-row:1/4;display:grid;place-items:center;width:34px;height:34px;border-radius:9px;background:var(--green-soft);color:var(--green-dark);font-style:normal;font-weight:800}
    .experiment-variant b{font-size:15px}.experiment-variant span{font-size:11px;color:var(--muted)}
    .experiment-decision{margin:11px 0 0;padding:9px 11px;border-radius:10px;background:#f0f7f4;font-size:12px}
    .experiment-decision.winner{background:#e4f6ee;color:var(--green-dark);font-weight:700}
    .error-box{padding:38px 20px;text-align:center}
    .error-box h2{margin-bottom:7px;font-size:18px}.error-box p{color:var(--muted)}
    .loading{padding:50px;text-align:center;color:var(--muted)}
    .spinner{display:inline-block;width:22px;height:22px;margin-bottom:9px;border:3px solid #dcebe5;border-top-color:var(--green);border-radius:50%;animation:spin .8s linear infinite}
    @keyframes spin{to{transform:rotate(360deg)}}
    @media(max-width:1100px){.summary-grid{grid-template-columns:repeat(3,1fr)}}
    @media(max-width:850px){.dashboard-grid,.dashboard-grid.equal{grid-template-columns:1fr}.report-guide{grid-template-columns:1fr}}
    @media(max-width:600px){
      .toolbar{align-items:stretch}.toolbar label{width:100%}.toolbar .field,.toolbar .btn{flex:1 1 calc(50% - 6px)}.refresh{margin:0}
      .summary-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
      .stat{padding:14px 12px}.stat-value{font-size:18px}
      .funnel{padding-inline:15px}.funnel-row{grid-template-columns:95px minmax(65px,1fr) 60px;gap:8px}
      .quality{grid-template-columns:1fr}.score{margin:auto}.experiment-variants{grid-template-columns:1fr}
      .bars,.rank-list,.notes{padding-inline:15px}
    }
    @media(max-width:350px){.summary-grid{grid-template-columns:1fr}.toolbar .field,.toolbar .btn{flex-basis:100%}}
  `;
  const body = `
  <style>${styles}</style>
  <main class="page">
    <section class="intro">
      <div>
        <p class="eyebrow">گزارش فروش و بازاریابی</p>
        <h1>فروش و نتیجه کمپین‌ها</h1>
        <p class="lead">از همین صفحه می‌توانید بفهمید کاربران از کجا آمده‌اند، کدام کمپین فروش ساخته و کجای مسیر خرید ریزش داشته است.</p>
      </div>
      <a class="btn" href="/utm-builder.html">ساخت لینک کمپین</a>
    </section>
    <section class="panel toolbar" aria-label="فیلترهای گزارش">
      <label for="days">بازه گزارش</label>
      <select class="field" id="days">
        <option value="7">۷ روز گذشته</option>
        <option value="30" selected>۳۰ روز گذشته</option>
        <option value="90">۹۰ روز گذشته</option>
        <option value="180">۱۸۰ روز گذشته</option>
      </select>
      <input class="field search" id="campaignSearch" type="search" placeholder="جست‌وجو میان کمپین‌ها" aria-label="جست‌وجوی کمپین">
      <button class="btn" id="exportReport" type="button">خروجی گزارش</button>
      <button class="btn refresh" id="refresh" type="button">به‌روزرسانی</button>
      <span class="status" id="updated" aria-live="polite"></span>
    </section>
    <section class="panel report-guide" aria-label="راهنمای کوتاه گزارش"><div><b>بازدیدکننده</b><span>تعداد سشن‌های یکتا در بازه انتخابی</span></div><div><b>نرخ تبدیل</b><span>درصد بازدیدکنندگانی که خرید موفق داشته‌اند</span></div><div><b>فروش</b><span>جمع سفارش‌هایی که پرداختشان تأیید شده است</span></div></section>
    <div id="app"><div class="panel loading"><span class="spinner"></span><br>در حال دریافت گزارش…</div></div>
  </main>`;

  const script = `
  (function(){
    'use strict';
    var app = document.getElementById('app');
    var days = document.getElementById('days');
    var search = document.getElementById('campaignSearch');
    var refresh = document.getElementById('refresh');
    var exportReport = document.getElementById('exportReport');
    var updated = document.getElementById('updated');
    var currentData = null;
    var formatter = new Intl.NumberFormat('fa-IR');
    var moneyFormatter = new Intl.NumberFormat('fa-IR');

    function safe(value){return String(value == null ? '' : value).replace(/[&<>"']/g,function(char){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char];});}
    function num(value){return formatter.format(Number(value)||0);}
    function money(value){return moneyFormatter.format(Math.round(Number(value)||0))+' تومان';}
    function pct(value){return num(Number(value)||0)+'٪';}
    function faLabel(value){
      var labels={direct:'مستقیم',none:'بدون رسانه',unknown:'نامشخص',google:'گوگل',instagram:'اینستاگرام',telegram:'تلگرام',meta:'متا',organic:'جست‌وجوی طبیعی',cpc:'تبلیغ کلیکی',social:'شبکه اجتماعی','paid-social':'تبلیغ شبکه اجتماعی',referral:'ارجاع از سایت دیگر',utm:'لینک UTM','click-id':'شناسه تبلیغ',referrer:'ارجاع‌دهنده',homepage:'صفحه اصلی',hero:'هرو صفحه اصلی'};
      return labels[String(value||'').toLowerCase()]||String(value||'نامشخص');
    }
    function change(value){
      var amount=Number(value)||0;
      var cls=amount>0?'up':amount<0?'down':'';
      var label=amount===0?'بدون تغییر':(amount>0?'افزایش ':'کاهش ')+pct(Math.abs(amount));
      return '<span class="change '+cls+'">'+label+' نسبت به بازه قبل</span>';
    }
    function stat(label,value,delta){
      return '<article class="panel stat"><span class="stat-label">'+label+'</span><strong class="stat-value" title="'+safe(value)+'">'+safe(value)+'</strong>'+change(delta)+'</article>';
    }
    function empty(text){return '<div class="empty">'+safe(text)+'</div>';}
    function rankList(rows,metric){
      if(!Array.isArray(rows)||!rows.length)return empty('برای این بازه داده‌ای ثبت نشده است.');
      var max=Math.max.apply(null,rows.map(function(row){return Number(row[metric]||0);}).concat([1]));
      return '<div class="rank-list">'+rows.slice(0,8).map(function(row){
        var value=Number(row[metric]||0);
        return '<div class="rank-row"><div class="rank-top"><span class="rank-name" title="'+safe(row.name||'نامشخص')+'">'+safe(faLabel(row.name))+'</span><span class="rank-value">'+num(value)+'</span></div><div class="rank-line"><span style="width:'+Math.max(2,Math.round(value/max*100))+'%"></span></div></div>';
      }).join('')+'</div>';
    }
    function section(title,subtitle,content){
      return '<section class="panel"><div class="panel-head"><div><h2>'+title+'</h2>'+(subtitle?'<p>'+subtitle+'</p>':'')+'</div></div>'+content+'</section>';
    }
    function renderFunnel(rows){
      if(!Array.isArray(rows)||!rows.length)return empty('هنوز داده‌ای برای قیف خرید ثبت نشده است.');
      var first=Math.max(Number(rows[0].value)||0,1);
      return '<div class="funnel">'+rows.map(function(row,index){
        var value=Number(row.value)||0;
        var previous=index?Number(rows[index-1].value)||0:first;
        var pass=previous?Math.round(value/previous*1000)/10:0;
        return '<div class="funnel-row"><span class="funnel-label">'+safe(row.label)+'</span><div class="track"><span style="width:'+Math.max(value?3:0,Math.min(100,value/first*100))+'%"></span></div><span class="funnel-meta">'+num(value)+(index?' · '+pct(pass):'')+'</span></div>';
      }).join('')+'</div>';
    }
    function renderRevenue(rows){
      if(!Array.isArray(rows)||!rows.length)return empty('در این بازه فروش پرداخت‌شده‌ای ثبت نشده است.');
      var max=Math.max.apply(null,rows.map(function(row){return Number(row.revenue)||0;}).concat([1]));
      return '<div class="bars" aria-label="فروش روزانه">'+rows.map(function(row){
        var height=Math.max(3,Math.round((Number(row.revenue)||0)/max*145));
        return '<div class="day" title="'+safe(row.date)+'، '+safe(money(row.revenue))+'"><span class="day-bar" style="height:'+height+'px"></span><span class="day-label">'+safe(String(row.date||'').slice(5))+'</span></div>';
      }).join('')+'</div>';
    }
    function filteredCampaigns(){
      var rows=Array.isArray(currentData&&currentData.campaignPerformance)?currentData.campaignPerformance:[];
      var query=String(search.value||'').trim().toLowerCase();
      return query?rows.filter(function(row){return String(row.name||'').toLowerCase().indexOf(query)>-1||String(row.utmId||'').toLowerCase().indexOf(query)>-1;}):rows;
    }
    function campaignTable(){
      var rows=filteredCampaigns();
      if(!rows.length)return empty(search.value?'کمپینی با این عبارت پیدا نشد.':'هنوز ورودی یا فروشی برای کمپین‌ها ثبت نشده است.');
      return '<div class="table-wrap"><table><thead><tr><th>نام گزارش</th><th>شناسه</th><th>وضعیت</th><th>بازدیدکننده</th><th>خرید</th><th>نرخ تبدیل</th><th>میانگین سفارش</th><th>فروش</th></tr></thead><tbody>'+rows.map(function(row){
        var average=Number(row.purchases)?Number(row.revenue)/Number(row.purchases):0;
        return '<tr><td class="campaign-name" title="'+safe(row.name)+'">'+safe(row.name||'بدون نام')+'</td><td>'+safe(row.utmId||'—')+'</td><td>'+(row.active?'فعال':'پایان‌یافته')+'</td><td>'+num(row.sessions)+'</td><td>'+num(row.purchases)+'</td><td>'+pct(row.conversionRate)+'</td><td>'+money(average)+'</td><td>'+money(row.revenue)+'</td></tr>';
      }).join('')+'</tbody></table></div>';
    }
    function renderCampaignSection(){
      var holder=document.getElementById('campaignRows');
      if(holder)holder.innerHTML=campaignTable();
    }
    function experimentTable(rows){
      if(!Array.isArray(rows)||!rows.length)return empty('هنوز تست A/B کامل با دو نسخه فعال نشده است.');
      return '<div class="experiment-list">'+rows.map(function(row){
        var decision='برای نتیجه قابل اتکا، هر نسخه حداقل ۱۰۰ بازدیدکننده و مجموعاً ۱۰ خرید لازم دارد.';
        var decisionClass='';
        if(row.totalVisitors&&!row.balanced)decision='تقسیم بازدید متعادل نیست؛ درصد نمایش دو نسخه را بررسی کنید.';
        else if(row.enoughSample&&!row.significant)decision='داده کافی جمع شده، اما اختلاف نسخه‌ها هنوز قطعی نیست.';
        else if(row.winner){decision='نسخه '+safe(row.winner)+' با اطمینان آماری نتیجه بهتری داشته است.';decisionClass=' winner';}
        function variant(item,name){return '<div class="experiment-variant"><i>'+name+'</i><b>'+pct(item.conversionRate)+'</b><span>'+num(item.visitors)+' بازدیدکننده · '+num(item.purchases)+' خرید</span><span>'+money(item.revenue)+' فروش</span></div>';}
        return '<article class="experiment-card"><div class="experiment-card-head"><div><b>'+safe(row.key||'تست بدون نام')+'</b><br><small>تقسیم بازدید A: '+pct(row.balanceA)+' · تغییر B نسبت به A: '+(Number(row.lift)>0?'+':'')+pct(row.lift)+'</small></div></div><div class="experiment-variants">'+variant(row.a,'A')+variant(row.b,'B')+'</div><p class="experiment-decision'+decisionClass+'">'+decision+'</p></article>';
      }).join('')+'</div>';
    }
    function acquisitionTable(rows){
      if(!Array.isArray(rows)||!rows.length)return empty('هنوز داده‌ای برای مقایسه مسیرهای ورودی ثبت نشده است.');
      return '<div class="table-wrap"><table><thead><tr><th>منبع</th><th>رسانه</th><th>بازدیدکننده</th><th>خرید</th><th>نرخ تبدیل</th><th>میانگین سفارش</th><th>فروش</th></tr></thead><tbody>'+rows.map(function(row){return '<tr><td><b>'+safe(faLabel(row.source))+'</b></td><td>'+safe(faLabel(row.medium))+'</td><td>'+num(row.visitors)+'</td><td>'+num(row.purchases)+'</td><td>'+pct(row.conversionRate)+'</td><td>'+money(row.averageOrderValue)+'</td><td>'+money(row.revenue)+'</td></tr>';}).join('')+'</tbody></table></div>';
    }
    function quality(data){
      var q=data.dataQuality||{};
      return '<div class="quality"><div class="score" aria-label="امتیاز کیفیت ثبت لینک‌ها '+num(q.score)+' از ۱۰۰">'+num(q.score)+'</div><div class="quality-list"><div><span>ورودی مستقیم یا بدون کمپین</span><strong>'+pct(q.directRate)+'</strong></div><div><span>ورودی کمپین بدون شناسه UTM</span><strong>'+num(q.missingUtmId)+'</strong></div><div><span>کل ورودی‌های کمپین</span><strong>'+num(q.campaignVisits)+'</strong></div><p class="muted">هر تبلیغ را با یک لینک و شناسه جدا منتشر کنید تا فروش آن قابل پیگیری بماند.</p></div></div>';
    }
    function notes(data){
      var q=data.dataQuality||{};
      var funnel=Array.isArray(data.funnel)?data.funnel:[];
      var cart=funnel.find(function(item){return item.key==='cart';})||{};
      var purchase=funnel.find(function(item){return item.key==='purchase';})||{};
      var messages=[];
      if(Number(q.missingUtmId)>0)messages.push(num(q.missingUtmId)+' ورودی کمپین شناسه UTM ندارد؛ لینک این تبلیغ‌ها را در لینک‌ساز دوباره بررسی کنید.');
      if(Number(cart.value)>0&&Number(purchase.value)/Number(cart.value)<.35)messages.push('بخش زیادی از سبدها به خرید نمی‌رسند؛ خطاهای پرداخت و هزینه ارسال را بررسی کنید.');
      var best=(data.campaignPerformance||[]).find(function(row){return Number(row.revenue)>0;});
      if(best)messages.push('بیشترین فروش کمپین‌ها در این بازه مربوط به «'+String(best.name||'بدون نام')+'» بوده است.');
      if(!messages.length)messages.push('برای جمع‌بندی دقیق‌تر، ثبت بازدید و فروش کمپین‌ها باید چند روز ادامه پیدا کند.');
      return '<div class="notes">'+messages.slice(0,3).map(function(item){return '<div class="note">'+safe(item)+'</div>';}).join('')+'</div>';
    }
    function recentTable(rows){
      if(!Array.isArray(rows)||!rows.length)return empty('بازدید تازه‌ای در این بازه ثبت نشده است.');
      return '<div class="table-wrap"><table><thead><tr><th>زمان</th><th>صفحه</th><th>منبع</th><th>رسانه</th><th>کمپین</th><th>دستگاه</th></tr></thead><tbody>'+rows.slice(0,15).map(function(row){
        var date=row.createdAt?new Date(row.createdAt).toLocaleString('fa-IR'):'—';
        return '<tr><td>'+safe(date)+'</td><td>'+safe(row.path||'—')+'</td><td>'+safe(faLabel(row.source))+'</td><td>'+safe(faLabel(row.medium))+'</td><td>'+safe(row.campaign||'—')+'</td><td>'+safe(faLabel(row.device))+'</td></tr>';
      }).join('')+'</tbody></table></div>';
    }
    function render(data){
      currentData=data;
      var t=data.totals||{},c=data.comparison||{};
      app.innerHTML=
        '<section class="summary-grid">'+
          stat('فروش پرداخت‌شده',money(t.revenue),c.revenue)+
          stat('خرید موفق',num(t.purchases),c.purchases)+
          stat('نرخ تبدیل',pct(t.conversionRate),c.conversionRate)+
          stat('میانگین هر سفارش',money(t.averageOrderValue),c.averageOrderValue)+
          stat('بازدیدکننده',num(t.visitors),c.visitors)+
          stat('مرجوعی',num(t.refunds),c.refunds)+
        '</section>'+
        '<div class="dashboard-grid">'+
          section('مسیر خرید','عبور کاربران از بازدید تا خرید',renderFunnel(data.funnel))+
          section('فروش روزانه','فقط سفارش‌های پرداخت‌شده',renderRevenue(data.revenueByDay))+
        '</div>'+
        '<div class="dashboard-grid equal">'+
          section('منبع ورود','بر اساس بازدیدهای ثبت‌شده',rankList(data.sources,'visitors'))+
          section('نوع رسانه','مانند جست‌وجو، پیامک یا شبکه اجتماعی',rankList(data.mediums,'visitors'))+
        '</div>'+ 
        '<section class="panel" style="margin-bottom:16px"><div class="panel-head"><div><h2>فروش هر مسیر ورودی</h2><p>بازدید، خرید و مبلغ فروش را کنار هم ببینید؛ این جدول برای تصمیم بودجه مناسب‌تر است.</p></div></div>'+acquisitionTable(data.acquisitionPerformance)+'</section>'+ 
        '<div class="dashboard-grid equal">'+
          section('روش تشخیص ورودی','UTM، شناسه تبلیغ، ارجاع یا ورود مستقیم',rankList(data.attributionMethods,'visitors'))+
          section('دامنه‌های ارجاع‌دهنده','دامنه‌هایی که کاربر را به چویل رسانده‌اند',rankList(data.referrerHosts,'visitors'))+
        '</div>'+
        '<section class="panel" style="margin-bottom:16px"><div class="panel-head"><div><h2>نتیجه کمپین‌ها</h2><p>هر ردیف نشان می‌دهد یک نام UTM چه تعداد بازدید و فروش ساخته است.</p></div></div><div id="campaignRows">'+campaignTable()+'</div></section>'+ 
        '<section class="panel" style="margin-bottom:16px"><div class="panel-head"><div><h2>نتیجه تست A/B</h2><p>هر کاربر فقط یک نسخه ثابت می‌بیند؛ نتیجه براساس خرید پرداخت‌شده محاسبه می‌شود.</p></div></div>'+experimentTable(data.experimentInsights)+'</section>'+ 
        '<div class="dashboard-grid equal">'+
          section('صفحه‌های ورود','اولین صفحه‌ای که کاربر دیده است',rankList(data.landingPages,'views'))+
          section('کیفیت ثبت لینک‌ها','کامل‌بودن اطلاعات UTM',quality(data))+
        '</div>'+
        '<div class="dashboard-grid equal">'+
          section('چند نکته از این بازه','جمع‌بندی مستقیم از همین آمار',notes(data))+
          section('بازدیدهای تازه','آخرین رویدادهای ثبت‌شده',recentTable(data.recent))+
        '</div>';
    }
    function csvCell(value){
      var text=String(value==null?'':value);
      if(/^[=+\\-@]/.test(text))text="'"+text;
      return '"'+text.replace(/"/g,'""')+'"';
    }
    function downloadReport(){
      if(!currentData){return;}
      var rows=[['نوع گزارش','نام/منبع','رسانه یا شناسه','بازدیدکننده','خرید','نرخ تبدیل','فروش']];
      (currentData.acquisitionPerformance||[]).forEach(function(row){rows.push(['مسیر ورودی',faLabel(row.source),faLabel(row.medium),row.visitors,row.purchases,row.conversionRate+'%',row.revenue]);});
      (currentData.campaignPerformance||[]).forEach(function(row){rows.push(['کمپین',row.name,row.utmId||'',row.sessions,row.purchases,row.conversionRate+'%',row.revenue]);});
      var csv='\ufeff'+rows.map(function(row){return row.map(csvCell).join(',');}).join('\\r\\n');
      var href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
      var anchor=document.createElement('a');anchor.href=href;anchor.download='chavill-analytics-'+days.value+'d.csv';document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(function(){URL.revokeObjectURL(href);},1000);
    }
    async function load(){
      refresh.disabled=true;
      refresh.textContent='در حال دریافت…';
      updated.textContent='';
      if(!currentData)app.innerHTML='<div class="panel loading"><span class="spinner"></span><br>در حال دریافت گزارش…</div>';
      try{
        var response=await fetch('/api/admin/analytics?days='+encodeURIComponent(days.value),{headers:{Accept:'application/json'},credentials:'same-origin'});
        var payload=await response.json().catch(function(){return {};});
        if(!response.ok)throw new Error(payload.message||'دریافت گزارش انجام نشد.');
        if(!payload||typeof payload!=='object'||!payload.totals)throw new Error('پاسخ گزارش کامل نیست.');
        render(payload);
        updated.textContent='به‌روزرسانی: '+new Date().toLocaleTimeString('fa-IR',{hour:'2-digit',minute:'2-digit'});
      }catch(error){
        app.innerHTML='<div class="panel error-box"><h2>گزارش در دسترس نیست</h2><p>'+safe(error.message||'ارتباط با سرور برقرار نشد.')+'</p><button class="btn btn-primary" id="retry" type="button">تلاش دوباره</button></div>';
        var retry=document.getElementById('retry');if(retry)retry.addEventListener('click',load,{once:true});
      }finally{
        refresh.disabled=false;
        refresh.textContent='به‌روزرسانی';
      }
    }
    days.addEventListener('change',load);
    refresh.addEventListener('click',load);
    exportReport.addEventListener('click',downloadReport);
    search.addEventListener('input',renderCampaignSection);
    load();
  }());`;
  return shell({ title: 'گزارش فروش و کمپین‌ها | چویل', current: 'analytics', body, script });
}

function renderUtmStudio(origin = '') {
  const safeOrigin = String(origin || '').replace(/[<>"']/g, '');
  const styles = `
    .studio-grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(310px,.85fr);gap:16px;align-items:start}
    .form-body{display:grid;gap:17px;padding:6px 20px 22px}
    .field-group{display:grid;gap:7px;min-width:0}
    .field-group label{font-size:12px;font-weight:800}
    .field-group small{color:var(--muted);font-size:11px}
    .input{width:100%;min-height:46px;border:1px solid var(--line);border-radius:12px;background:#fff;color:var(--ink);padding:10px 12px;direction:ltr;text-align:left}
    .input:focus{border-color:var(--green)}
    textarea.input{min-height:92px;resize:vertical;word-break:break-all}
    .form-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}
    .presets{display:flex;gap:7px;flex-wrap:wrap}
    .preset{min-height:38px;padding:7px 11px;border:1px solid var(--line);border-radius:999px;background:#fff;color:var(--ink);font-size:11px;font-weight:700}
    .preset:hover{border-color:#9fcab9;background:#f5fbf8}
    .actions{display:flex;gap:8px;flex-wrap:wrap}
    .actions .btn{flex:1 1 120px}
    .message{min-height:26px;font-size:12px;color:var(--muted)}
    .message.error{color:var(--danger)}.message.success{color:var(--green-dark)}
    .side{display:grid;gap:16px}
    .checklist{display:grid;gap:9px;padding:6px 20px 20px}
    .check{display:flex;align-items:flex-start;gap:9px;padding:9px 10px;border-radius:10px;background:#f7faf8;font-size:12px}
    .check-dot{flex:0 0 9px;width:9px;height:9px;margin-top:6px;border-radius:50%;background:#c5d1cc}
    .check.ok .check-dot{background:var(--green)}.check.warn .check-dot{background:#d99a19}
    .history-note{margin:0;padding:0 20px 10px;color:var(--muted);font-size:11px}
    .history{display:grid;gap:9px;max-height:525px;overflow:auto;padding:4px 14px 16px}
    .history-item{min-width:0;padding:12px;border:1px solid #e4ece8;border-radius:12px;background:#fbfdfc}
    .history-title{display:flex;justify-content:space-between;gap:10px;margin-bottom:4px;font-size:12px}
    .history-title strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .history-link{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:10px;direction:ltr;text-align:left}
    .history-actions{display:flex;gap:6px;margin-top:9px}
    .history-actions button{min-height:34px;border:1px solid var(--line);border-radius:9px;background:#fff;padding:5px 10px;font-size:10px;font-weight:700}
    .history-actions .remove{color:var(--danger)}
    .preview{margin-bottom:16px}
    .preview .form-body{padding-top:4px}
    .advanced{border:1px solid var(--line);border-radius:13px;background:#fbfdfc}
    .advanced summary{padding:12px 14px;cursor:pointer;font-size:12px;font-weight:800}
    .advanced-fields{display:grid;gap:14px;padding:2px 13px 14px}
    .result-summary{display:grid;gap:7px;padding:0 20px 18px}
    .result-summary div{display:flex;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:9px;background:#f7faf8;font-size:11px}
    @media(max-width:900px){.studio-grid{grid-template-columns:1fr}}
    @media(max-width:600px){
      .form-body{padding-inline:15px}.form-row{grid-template-columns:1fr}
      .actions{display:grid;grid-template-columns:1fr 1fr}.actions .btn:first-child{grid-column:1/-1}
      .checklist{padding-inline:15px}.history-note{padding-inline:15px}
    }
    @media(max-width:350px){.actions{grid-template-columns:1fr}.actions .btn:first-child{grid-column:auto}}
  `;
  const body = `
  <style>${styles}</style>
  <main class="page">
    <section class="intro">
      <div>
        <p class="eyebrow">ابزار کمپین</p>
        <h1>لینک‌ساز کمپین</h1>
        <p class="lead">برای هر تبلیغ یک لینک جدا بسازید تا منبع ورود و نتیجه فروش آن در گزارش‌ها مشخص بماند.</p>
      </div>
      <a class="btn" href="/analytics.html">مشاهده گزارش فروش</a>
    </section>
    <div class="studio-grid">
      <section class="panel">
        <div class="panel-head"><div><h2>ساخت لینک قابل گزارش</h2><p>مقصد، محل انتشار و یک نام قابل تشخیص برای گزارش کافی است.</p></div></div>
        <form class="form-body" id="utmForm" novalidate>
          <div class="field-group">
            <label for="destination">نشانی صفحه مقصد</label>
            <input class="input" id="destination" name="destination" type="url" inputmode="url" autocomplete="url" value="${safeOrigin}/" required>
            <small>برای امنیت کاربران، مقصد باید یکی از صفحه‌های همین فروشگاه باشد.</small>
            <div class="presets"><button class="preset" type="button" data-destination="/">خانه</button><button class="preset" type="button" data-destination="/products">محصولات</button><button class="preset" type="button" data-destination="/products?discounted=true">تخفیف‌دارها</button><button class="preset" type="button" data-destination="/contact">پشتیبانی</button></div>
          </div>
          <div class="field-group">
            <label>انتخاب سریع</label>
            <div class="presets">
              <button class="preset" type="button" data-source="instagram" data-medium="social">اینستاگرام</button>
              <button class="preset" type="button" data-source="telegram" data-medium="social">تلگرام</button>
              <button class="preset" type="button" data-source="sms" data-medium="message">پیامک</button>
              <button class="preset" type="button" data-source="google" data-medium="cpc">تبلیغ گوگل</button>
              <button class="preset" type="button" data-source="influencer" data-medium="referral">اینفلوئنسر</button>
            </div>
          </div>
          <div class="field-group"><label for="campaign">نامی که در گزارش می‌بینید</label><input class="input" id="campaign" name="campaign" placeholder="summer-sale" required><small>کوتاه و مشخص بنویسید؛ مثلاً نام مناسبت یا تبلیغ.</small></div>
          <details class="advanced">
            <summary>تنظیمات پیشرفته UTM</summary>
            <div class="advanced-fields">
              <div class="form-row"><div class="field-group"><label for="source">منبع ورود</label><input class="input" id="source" name="source" placeholder="instagram" required></div><div class="field-group"><label for="medium">نوع رسانه</label><input class="input" id="medium" name="medium" placeholder="social" required></div></div>
              <div class="field-group"><label for="utmId">شناسه ثابت کمپین</label><input class="input" id="utmId" name="utmId" placeholder="cmp-summer-sale" required><small>این مقدار خودکار ساخته می‌شود. فقط وقتی ساختار نام‌گذاری مشخصی دارید تغییرش دهید.</small></div>
              <div class="form-row"><div class="field-group"><label for="content">نسخه محتوا <span class="muted">(اختیاری)</span></label><input class="input" id="content" name="content" placeholder="story-a"></div><div class="field-group"><label for="term">گروه مخاطب <span class="muted">(اختیاری)</span></label><input class="input" id="term" name="term" placeholder="returning-users"></div></div>
            </div>
          </details>
          <div class="message" id="formMessage" role="status" aria-live="polite"></div>
          <div class="actions">
            <button class="btn btn-primary" id="save" type="submit">ذخیره در سابقه</button>
            <button class="btn" id="copy" type="button">کپی لینک</button>
            <button class="btn" id="openLink" type="button">بررسی در تب جدید</button>
            <button class="btn" id="clear" type="button">فرم تازه</button>
          </div>
        </form>
      </section>
      <aside class="side">
        <section class="panel preview">
          <div class="panel-head"><div><h2>لینک نهایی</h2><p>پیش از انتشار، مقصد و نام کمپین را یک‌بار بررسی کنید.</p></div></div>
          <div class="form-body"><textarea class="input" id="output" readonly aria-label="لینک نهایی کمپین"></textarea></div>
          <div class="result-summary" id="resultSummary"></div>
        </section>
        <section class="panel">
          <div class="panel-head"><div><h2>بررسی لینک</h2><p>وضعیت فرم با هر تغییر به‌روز می‌شود.</p></div></div>
          <div class="checklist" id="checklist"></div>
        </section>
        <section class="panel">
          <div class="panel-head"><div><h2>لینک‌های اخیر</h2></div></div>
          <p class="history-note">این فهرست فقط روی همین مرورگر ذخیره می‌شود.</p>
          <div class="history" id="history"></div>
        </section>
      </aside>
    </div>
  </main>`;

  const script = `
  (function(){
    'use strict';
    var form=document.getElementById('utmForm');
    var fields={destination:document.getElementById('destination'),source:document.getElementById('source'),medium:document.getElementById('medium'),campaign:document.getElementById('campaign'),utmId:document.getElementById('utmId'),content:document.getElementById('content'),term:document.getElementById('term')};
    var output=document.getElementById('output');
    var message=document.getElementById('formMessage');
    var checklist=document.getElementById('checklist');
    var history=document.getElementById('history');
    var resultSummary=document.getElementById('resultSummary');
    var saveButton=document.getElementById('save');
    var copyButton=document.getElementById('copy');
    var openButton=document.getElementById('openLink');
    var storageKey='chavill_utm_links_v2';
    var idManuallyChanged=false;

    function safe(value){return String(value==null?'':value).replace(/[&<>"']/g,function(char){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char];});}
    function normalize(value){
      var fa='۰۱۲۳۴۵۶۷۸۹',ar='٠١٢٣٤٥٦٧٨٩';
      return String(value||'').trim().toLowerCase().replace(/[۰-۹]/g,function(char){return String(fa.indexOf(char));}).replace(/[٠-٩]/g,function(char){return String(ar.indexOf(char));}).replace(/\\s+/g,'-').replace(/[^a-z0-9\\u0600-\\u06ff_-]+/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'').slice(0,120);
    }
    function setMessage(text,type){message.textContent=text||'';message.className='message'+(type?' '+type:'');}
    function readHistory(){try{var rows=JSON.parse(localStorage.getItem(storageKey)||'[]');return Array.isArray(rows)?rows:[];}catch(error){return [];}}
    function writeHistory(rows){try{localStorage.setItem(storageKey,JSON.stringify(rows.slice(0,20)));return true;}catch(error){setMessage('مرورگر اجازه ذخیره این فهرست را نداد.','error');return false;}}
    function values(){
      return {destination:fields.destination.value.trim(),source:normalize(fields.source.value),medium:normalize(fields.medium.value),campaign:normalize(fields.campaign.value),utmId:normalize(fields.utmId.value),content:normalize(fields.content.value),term:normalize(fields.term.value)};
    }
    function updateSummary(data){
      resultSummary.innerHTML='<div><span>در گزارش با نام</span><b>'+safe(data.campaign||'—')+'</b></div><div><span>مسیر ورودی</span><b>'+safe((data.source||'—')+' / '+(data.medium||'—'))+'</b></div>'+(data.content?'<div><span>نسخه محتوا</span><b>'+safe(data.content)+'</b></div>':'');
    }
    function destinationStatus(raw){
      try{
        var url=new URL(raw,location.origin);
        if(!/^https?:$/.test(url.protocol))return {ok:false,text:'نشانی مقصد معتبر نیست.'};
        if(url.origin!==location.origin)return {ok:false,text:'مقصد باید داخل همین فروشگاه باشد.'};
        return {ok:true,text:'مقصد داخل فروشگاه است.'};
      }catch(error){return {ok:false,text:'نشانی مقصد کامل نیست.'};}
    }
    function duplicateStatus(data){
      var same=readHistory().find(function(row){return row.campaign===data.campaign&&row.utmId&&data.utmId&&row.utmId!==data.utmId;});
      return same?{ok:false,text:'این نام کمپین قبلاً با شناسه دیگری ذخیره شده است.'}:{ok:true,text:'نام و شناسه کمپین باهم سازگارند.'};
    }
    function build(silent){
      var data=values();
      var destination=destinationStatus(data.destination);
      if(!destination.ok){output.value='';if(!silent)setMessage(destination.text,'error');updateChecks(data,destination);return '';}
      if(!data.source||!data.medium||!data.campaign||!data.utmId){output.value='';if(!silent)setMessage('منبع، رسانه، نام و شناسه کمپین را کامل کنید.','error');updateChecks(data,destination);return '';}
      try{
        var url=new URL(data.destination,location.origin);
        ['utm_source','utm_medium','utm_campaign','utm_id','utm_content','utm_term'].forEach(function(key){url.searchParams.delete(key);});
        url.searchParams.set('utm_source',data.source);
        url.searchParams.set('utm_medium',data.medium);
        url.searchParams.set('utm_campaign',data.campaign);
        url.searchParams.set('utm_id',data.utmId);
        if(data.content)url.searchParams.set('utm_content',data.content);else url.searchParams.delete('utm_content');
        if(data.term)url.searchParams.set('utm_term',data.term);else url.searchParams.delete('utm_term');
        output.value=url.toString();
        updateSummary(data);
        updateChecks(data,destination);
        if(!silent)setMessage('');
        return output.value;
      }catch(error){output.value='';if(!silent)setMessage('ساخت لینک انجام نشد؛ مقصد را بررسی کنید.','error');return '';}
    }
    function check(text,state){return '<div class="check '+(state?'ok':'warn')+'"><span class="check-dot"></span><span>'+safe(text)+'</span></div>';}
    function updateChecks(data,destination){
      data=data||values();destination=destination||destinationStatus(data.destination);
      var duplicate=duplicateStatus(data);
      checklist.innerHTML=
        check(destination.text,destination.ok)+
        check(data.source&&data.medium?'منبع و نوع رسانه مشخص‌اند.':'منبع و نوع رسانه را وارد کنید.',Boolean(data.source&&data.medium))+
        check(data.campaign?'نام کمپین مشخص است.':'نام کمپین را وارد کنید.',Boolean(data.campaign))+
        check(data.utmId?'شناسه ثابت کمپین مشخص است.':'شناسه کمپین را وارد کنید.',Boolean(data.utmId))+
        check(duplicate.text,duplicate.ok);
    }
    function renderHistory(){
      var rows=readHistory();
      if(!rows.length){history.innerHTML='<div class="empty" style="margin:0">هنوز لینکی ذخیره نکرده‌اید.</div>';return;}
      history.innerHTML=rows.map(function(row,index){
        return '<article class="history-item"><div class="history-title"><strong title="'+safe(row.campaign)+'">'+safe(row.campaign||'بدون نام')+'</strong><span class="muted">'+safe(row.date||'')+'</span></div><span class="history-link" title="'+safe(row.url)+'">'+safe(row.url)+'</span><div class="history-actions"><button type="button" data-copy="'+index+'">کپی</button><button class="remove" type="button" data-remove="'+index+'">حذف</button></div></article>';
      }).join('');
    }
    async function copyText(text){
      if(!text){setMessage('اول لینک را کامل کنید.','error');return;}
      try{
        await navigator.clipboard.writeText(text);
        setMessage('لینک کپی شد.','success');
      }catch(error){
        output.value=text;output.focus();output.select();
        var copied=false;try{copied=document.execCommand('copy');}catch(ignore){}
        setMessage(copied?'لینک کپی شد.':'کپی خودکار انجام نشد؛ لینک را دستی کپی کنید.',copied?'success':'error');
      }
    }
    Object.keys(fields).forEach(function(key){
      fields[key].addEventListener('input',function(){
        if(key==='utmId')idManuallyChanged=Boolean(fields.utmId.value.trim());
        if(key==='campaign'&&!idManuallyChanged)fields.utmId.value=normalize(fields.campaign.value)?'cmp-'+normalize(fields.campaign.value):'';
        build(true);
      });
      fields[key].addEventListener('blur',function(){if(key!=='destination')fields[key].value=normalize(fields[key].value);build(true);});
    });
    document.querySelectorAll('[data-source]').forEach(function(button){
      button.addEventListener('click',function(){
        fields.source.value=button.dataset.source||'';fields.medium.value=button.dataset.medium||'';
        if(!fields.campaign.value.trim())fields.campaign.value=normalize((button.dataset.source||'campaign')+'-'+new Date().toISOString().slice(0,7));
        if(!idManuallyChanged)fields.utmId.value=fields.campaign.value?'cmp-'+normalize(fields.campaign.value):'';
        build(true);fields.campaign.focus();
      });
    });
    document.querySelectorAll('[data-destination]').forEach(function(button){button.addEventListener('click',function(){fields.destination.value=location.origin+(button.dataset.destination||'/');build(true);});});
    form.addEventListener('submit',function(event){
      event.preventDefault();
      if(saveButton.disabled)return;
      var url=build(false);if(!url)return;
      var data=values(),rows=readHistory();
      if(rows.some(function(row){return row.url===url;})){setMessage('این لینک قبلاً ذخیره شده است.','error');return;}
      var duplicate=duplicateStatus(data);if(!duplicate.ok){setMessage(duplicate.text,'error');return;}
      saveButton.disabled=true;
      try{
        rows.unshift({url:url,campaign:data.campaign,utmId:data.utmId,date:new Date().toLocaleDateString('fa-IR')});
        if(writeHistory(rows)){renderHistory();updateChecks();setMessage('لینک در این مرورگر ذخیره شد.','success');}
      }finally{saveButton.disabled=false;}
    });
    copyButton.addEventListener('click',function(){copyText(build(false));});
    openButton.addEventListener('click',function(){var url=build(false);if(url)window.open(url,'_blank','noopener,noreferrer');});
    document.getElementById('clear').addEventListener('click',function(){
      form.reset();fields.destination.value=location.origin+'/';idManuallyChanged=false;output.value='';resultSummary.innerHTML='';setMessage('');updateChecks();fields.destination.focus();
    });
    history.addEventListener('click',function(event){
      var copy=event.target.closest('[data-copy]'),remove=event.target.closest('[data-remove]'),rows=readHistory();
      if(copy){var row=rows[Number(copy.dataset.copy)];if(row)copyText(row.url);}
      if(remove){rows.splice(Number(remove.dataset.remove),1);writeHistory(rows);renderHistory();updateChecks();setMessage('لینک از این فهرست حذف شد.','success');}
    });
    renderHistory();build(true);
  }());`;
  return shell({ title: 'لینک‌ساز کمپین | چویل', current: 'utm', body, script });
}

module.exports = { renderGrowthDashboard, renderUtmStudio };
