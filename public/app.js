// public/app.js - AI News Radar Offline-First Engine
const DB_NAME = 'AIRadarDB';
const DB_VERSION = 1;
const STORE_NAME = 'newsStore';

let allNews = [];
let activeVendor = 'all';
let activeMinScore = 5;
let searchQuery = '';
let sortMode = 'latest';

const newsFeedEl = document.getElementById('newsFeed');
const emptyStateEl = document.getElementById('emptyState');
const syncStatusEl = document.getElementById('syncStatus');
const itemsCountDisplayEl = document.getElementById('itemsCountDisplay');
const lastUpdatedDisplayEl = document.getElementById('lastUpdatedDisplay');
const hudTotalCountEl = document.getElementById('hudTotalCount');
const hudBreakingCountEl = document.getElementById('hudBreakingCount');

function openDB() {
  return new Promise(function(resolve, reject) {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = function(event) {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = function() { resolve(request.result); };
    request.onerror = function() { reject(request.error); };
  });
}

async function getCachedNewsFromDB() {
  try {
    const db = await openDB();
    return new Promise(function(resolve) {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = function() {
        const rows = req.result || [];
        rows.sort(function(a, b) { return new Date(b.timestamp || 0) - new Date(a.timestamp || 0); });
        resolve(rows);
      };
      req.onerror = function() { resolve([]); };
    });
  } catch (err) {
    console.warn('IndexedDB read error:', err);
    return [];
  }
}

async function saveNewsToDB(items) {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.clear();
    for (const item of items) {
      store.put(item);
    }
  } catch (err) {
    console.warn('IndexedDB write error:', err);
  }
}

function formatTimeAgo(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  const now = new Date();
  const diffSec = Math.floor((now - date) / 1000);
  if (diffSec < 60) return 'เมื่อสักครู่';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return diffMin + ' นาทีที่แล้ว';
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return diffHours + ' ชม. ที่แล้ว';
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays <= 7) return diffDays + ' วันที่แล้ว';
  return date.toLocaleDateString('th-TH', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function getSourceBadge(item) {
  const id = item.id || '';
  const url = item.url || '';
  if (id.startsWith('bsky_') || url.includes('bsky.app')) {
    return '<span class="px-2 py-0.5 rounded-full font-medium bg-sky-500/15 text-sky-300 border border-sky-400/30 inline-flex items-center gap-1">🌐 Bluesky</span>';
  }
  if (id.startsWith('hn_') || url.includes('ycombinator.com')) {
    return '<span class="px-2 py-0.5 rounded-full font-medium bg-orange-500/15 text-orange-300 border border-orange-400/30 inline-flex items-center gap-1">🔥 Hacker News</span>';
  }
  if (id.startsWith('hf_') || url.includes('huggingface.co')) {
    return '<span class="px-2 py-0.5 rounded-full font-medium bg-amber-500/15 text-amber-300 border border-amber-400/30 inline-flex items-center gap-1">🤗 Hugging Face</span>';
  }
  if (id.startsWith('or_') || url.includes('openrouter.ai')) {
    return '<span class="px-2 py-0.5 rounded-full font-medium bg-violet-500/15 text-violet-300 border border-violet-400/30 inline-flex items-center gap-1">🤖 OpenRouter</span>';
  }
  if (id.startsWith('gn_') || url.includes('news.google.com') || url.includes('x.com')) {
    return '<span class="px-2 py-0.5 rounded-full font-medium bg-blue-500/15 text-blue-300 border border-blue-400/30 inline-flex items-center gap-1">📰 X / Web</span>';
  }
  return '<span class="px-2 py-0.5 rounded-full font-medium bg-gray-800/80 text-gray-300 border border-gray-700">📡 Web</span>';
}

function renderSignalMeter(score) {
  const s = Math.max(1, Math.min(10, Number(score) || 5));
  const activeBars = Math.ceil(s / 2);
  let barColor = 'bg-cyan-400';
  if (s >= 9) barColor = 'bg-rose-400 shadow-[0_0_6px_#fb7185]';
  else if (s >= 8) barColor = 'bg-amber-400 shadow-[0_0_6px_#fbbf24]';
  else if (s >= 7) barColor = 'bg-emerald-400 shadow-[0_0_6px_#34d399]';
  let html = '<span class="inline-flex items-end gap-[2px] h-3 ml-1" title="Signal Impact">';
  for (let i = 1; i <= 5; i++) {
    const h = 4 + i * 1.6;
    const cls = i <= activeBars ? barColor : 'bg-gray-700/70';
    html += '<span class="w-[2.5px] rounded-full ' + cls + '" style="height:' + h + 'px"></span>';
  }
  html += '</span>';
  return html;
}

function updateHudStats() {
  if (hudTotalCountEl) hudTotalCountEl.textContent = allNews.length;
  if (hudBreakingCountEl) hudBreakingCountEl.textContent = allNews.filter(function(n) { return (n.heat_score || 0) >= 80; }).length;
}

function renderFeed() {
  updateHudStats();

  const filtered = allNews.filter(function(item) {
    const matchVendor = activeVendor === 'all' || (item.vendor && item.vendor.toLowerCase() === activeVendor.toLowerCase());
    const matchScore = (item.heat_score || 0) >= (activeMinScore * 10);
    if (!matchVendor || !matchScore) return false;
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    const title = (item.title_th || '').toLowerCase();
    const summary = (item.summary_th || '').toLowerCase();
    const vendor = (item.vendor || '').toLowerCase();
    const cat = (item.tag || '').toLowerCase();
    const id = (item.id || '').toLowerCase();
    return title.includes(q) || summary.includes(q) || vendor.includes(q) || cat.includes(q) || id.includes(q);
  });

  itemsCountDisplayEl.textContent = 'SHOWING ' + filtered.length + ' / ' + allNews.length + ' SIGNALS';
  if (filtered.length === 0) {
    newsFeedEl.innerHTML = '';
    emptyStateEl.classList.remove('hidden');
    return;
  }
  emptyStateEl.classList.add('hidden');

  const cards = [];
  for (let idx = 0; idx < filtered.length; idx++) {
    const item = filtered[idx];
    const isBreaking = item.heat_score >= 80;
    const score = item.heat_score || 50;
    const scoreIcon = isBreaking ? '🔥' : '⚡';
    const signalBar = renderSignalMeter(score);
    const delayMs = Math.min(idx * 45, 450);

    let cardHtml = '<article class="news-card rounded-2xl bg-radarCard/85 backdrop-blur-md border ' +
      (isBreaking ? 'border-rose-500/35 hover:border-rose-400/60 breaking-scan' : 'border-radarBorder hover:border-emerald-400/45') +
      ' p-4 md:p-5 shadow-xl space-y-3" style="animation-delay:' + delayMs + 'ms">';
    cardHtml += '<div class="flex items-start justify-between gap-2">';
    cardHtml += '<div class="flex items-center gap-1.5 text-[11px] md:text-sm">';
    cardHtml += '<span class="font-mono inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border ' +
      (isBreaking ? 'bg-gradient-to-b from-rose-400 to-amber-400 shadow-[0_0_10px_rgba(244,63,94,0.25)]' : 'bg-gradient-to-b from-amber-400 to-emerald-400 shadow-[0_0_10px_#fbbf24]') +
      ' class="p-2.5 py-0.5 rounded-full">';
    cardHtml += scoreIcon + ' ' + score + '/10 ' + signalBar;
    cardHtml += '</span>';
    cardHtml += '<span class="px-2 py-0.5 rounded-full bg-white/5 border border-white/10">' + getSourceBadge(item) + '</span>';
    cardHtml += '<span class="px-2 py-0.5 rounded-full font-medium border ' + (isBreaking ? 'bg-rose-500/35' : 'bg-emerald-400/40') + '">' + (item.vendor || 'AI') + '</span>';
    cardHtml += '<span class="px-2 py-0.5 rounded-full font-medium border ' + (isBreaking ? 'bg-rose-500/30' : 'bg-emerald-400/40') + ' bg-emerald-400/35">' + (item.tag || 'LLM') + '</span>';
    cardHtml += '</div>';
    cardHtml += '<span class="font-mono text-[10px] md:text-sm text-gray-400 whitespace-nowrap pt-0.5">' + formatTimeAgo(item.timestamp) + '</span>';
    cardHtml += '</div>';
    cardHtml += '<h2 class="text-sm md:text-[17px] font-bold text-white leading-snug">';
    cardHtml += '<a href="' + item.url + '" target="_blank" rel="noopener noreferrer" class="hover:text-emerald-300 transition-colors inline-flex items-baseline gap-1.5">';
    cardHtml += '<span>' + (item.title_th || 'อัปเดตข่าว AI ใหม่') + '</span>';
    cardHtml += '</a></h2>';
    cardHtml += '<p class="text-xs md:text-sm text-gray-300/95 leading-relaxed bg-black/30 p-3 rounded-xl border border-white/5">';
    cardHtml += item.summary_th || '';
    cardHtml += '</p>';

    if (isBreaking && item.deep_dive_th) {
      cardHtml += '<div id="deepdive-' + item.id + '" class="accordion-grid">';
      cardHtml += '<div class="p-3.5 rounded-xl bg-gradient-to-br from-emerald-950/40 via-black/40 to-cyan-950/30 border border-emerald-400/30 space-y-2.5 text-xs text-gray-200">';
      cardHtml += '<div class="font-mono font-semibold text-emerald-300 text-[10px] uppercase tracking-widest flex items-center gap-1.5">';
      cardHtml += '<span class="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse"></span>';
      cardHtml += 'TECHNICAL DEEP-DIVE // AI ENGINEER BRIEF';
      cardHtml += '</div>';
      cardHtml += '<div class="p-2 rounded-lg bg-black/25 border border-white/5">';
      cardHtml += '<span class="text-cyan-300 font-semibold">⚙️ จุดเด่นทางเทคนิค:</span> ' + item.deep_dive_th.highlights;
      cardHtml += '</div>';
      cardHtml += '<div class="p-2 rounded-lg bg-black/25 border border-white/5">';
      cardHtml += '<span class="text-amber-300 font-semibold">⚖️ ข้อดี / ข้อควรระวัง:</span> ' + item.deep_dive_th.pros_cons;
      cardHtml += '</div>';
      cardHtml += '<div class="p-2 rounded-lg bg-black/25 border border-white/5">';
      cardHtml += '<span class="text-emerald-300 font-semibold">🚀 แนวทางเอาไปใช้จริง:</span> ' + item.deep_dive_th.actionable;
      cardHtml += '</div>';
      cardHtml += '</div></div>';
    }

    cardHtml += '<div class="pt-1 flex items-center justify-between gap-2 text-xs">';
    cardHtml += '<a href="' + item.url + '" target="_blank" rel="noopener noreferrer" class="group inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 font-semibold transition-colors">';
    cardHtml += '<span>อ่านต้นฉบับ</span>';
    cardHtml += '<svg class="w-3.5 h-3.5 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg></a>';
    if (isBreaking) {
      cardHtml += '<button id="deepdive-' + item.id + '" class="deepdive-toggle-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 hover:bg-emerald-500/25 hover:shadow-[0_0_18px_rgba(16,185,129,0.28)] font-semibold transition-all active:scale-95">';
      cardHtml += '<span>🔍 อ่านวิเคราะห์เจาะลึก</span>';
      cardHtml += '</button>';
    }
    cardHtml += '</div></article>';
    cards.push(cardHtml);
  }

  newsFeedEl.innerHTML = cards.join('');

  newsFeedEl.querySelectorAll('.deepdive-toggle-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      const target = document.getElementById(btn.dataset.deepdiveTarget);
      if (!target) return;
      const isOpen = target.classList.toggle('open');
      btn.innerHTML = isOpen ? '<span>ซ่อนวิเคราะห์เจาะลึก ▴</span>' : '<span>🔍 อ่านวิเคราะห์เจาะลึก</span>';
    });
  });

  newsFeedEl.querySelectorAll('.news-card').forEach(function(card) {
    card.addEventListener('mousemove', function(e) {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - rect.left) + 'px');
      card.style.setProperty('--my', (e.clientY - rect.top) + 'px');
    });
  });
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function setupListeners() {
  document.querySelectorAll('.sort-pill').forEach(function(btn) {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.sort-pill').forEach(function(b) {
        b.className = 'sort-pill px-3.5 py-1.5 rounded-full font-medium transition-all duration-200 bg-radarCard/80 border border-radarBorder text-gray-300 hover:border-emerald-400/40 hover:text-white whitespace-nowrap active:scale-95';
      });
      btn.className = 'sort-pill px-3.5 py-1.5 rounded-full font-semibold transition-all duration-200 bg-gradient-to-r from-emerald-400 to-cyan-400 text-gray-950 shadow-[0_0_16px_rgba(16,185,129,0.35)] whitespace-nowrap active:scale-95';
      sortMode = btn.dataset.sort;
      renderFeed();
    });
  });

  document.querySelectorAll('.cat-pill').forEach(function(btn) {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.cat-pill').forEach(function(b) {
        b.className = 'cat-pill px-3 py-1.5 rounded-full font-medium transition-all duration-200 bg-radarCard/80 border border-radarBorder text-gray-300 hover:border-emerald-400/40 hover:text-white whitespace-nowrap active:scale-95';
      });
      btn.className = 'cat-pill px-3 py-1.5 rounded-full font-semibold transition-all duration-200 bg-emerald-500/20 text-emerald-300 border border-emerald-400/50 whitespace-nowrap active:scale-95';
      activeVendor = btn.dataset.tag;
      activeMinScore = 5;
      renderFeed();
    });
  });

  const searchInputEl = document.getElementById('searchInput');
  const clearSearchBtnEl = document.getElementById('clearSearchBtn');
  searchInputEl.addEventListener('input', function(e) {
    searchQuery = e.target.value.trim();
    clearSearchBtnEl.classList.toggle('hidden', !searchQuery);
    renderFeed();
  });
  clearSearchBtnEl.addEventListener('click', function() {
    searchInputEl.value = '';
    searchQuery = '';
    clearSearchBtnEl.classList.add('hidden');
    renderFeed();
  });

  const refreshBtnEl = document.getElementById('refreshBtn');
  refreshBtnEl.addEventListener('click', function() {
    fetchLatestNews(true);
    fetchDigests();
  });

  const toggleDailyBtn = document.getElementById('toggleDailyBtn');
  const dailyAccordion = document.getElementById('dailyAccordion');
  const dailyLabel = document.getElementById('toggleDailyLabel');
  const dailyChev = document.getElementById('toggleDailyChev');
  if (toggleDailyBtn && dailyAccordion) {
    toggleDailyBtn.addEventListener('click', function() {
      const isOpen = dailyAccordion.classList.toggle('open');
      if (dailyLabel) dailyLabel.textContent = isOpen ? 'ซ่อนรายละเอียด' : 'ดู 3 เรื่องเด่น';
      if (dailyChev) dailyChev.classList.toggle('rotate-180', isOpen);
    });
  }

  const weeklyBtn = document.getElementById('weeklyBtn');
  const weeklyModal = document.getElementById('weeklyModal');
  const closeWeeklyBtn = document.getElementById('closeWeeklyBtn');
  if (weeklyBtn && weeklyModal) {
    weeklyBtn.addEventListener('click', function() { weeklyModal.classList.remove('hidden'); });
    closeWeeklyBtn.addEventListener('click', function() { weeklyModal.classList.add('hidden'); });
    weeklyModal.addEventListener('click', function(e) { if (e.target === weeklyModal) weeklyModal.classList.add('hidden'); });
    document.addEventListener('keydown', function(e) { if (e.key === 'Escape') weeklyModal.classList.add('hidden'); });
  }

  window.addEventListener('scroll', function() {
    const scrollTop = window.scrollY;
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    const pct = docHeight > 0 ? Math.min(100, (scrollTop / docHeight) * 100) : 0;
    document.getElementById('scrollProgress').style.width = pct + '%';
    const topBtn = document.getElementById('scrollTopBtn');
    const show = scrollTop > 320;
    topBtn.classList.toggle('opacity-0', !show);
    topBtn.classList.toggle('translate-y-4', !show);
    topBtn.classList.toggle('pointer-events-none', !show);
  }, { passive: true });

  document.getElementById('scrollTopBtn').addEventListener('click', function() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

async function fetchLatestNews(isManual) {
  if (isManual) {
    document.getElementById('refreshIcon').classList.add('animate-spin');
    syncStatusEl.textContent = 'SYNCING LIVE FEEDS...';
  }
  const githubRawUrl = 'https://raw.githubusercontent.com/nengpk5/hermes-radar-demo/master/public/data/news.json?t=' + Date.now();
  const localUrl = './data/news.json?t=' + Date.now();
  try {
    let res;
    try {
      res = await fetch(githubRawUrl);
      if (!res.ok) throw new Error('GitHub Raw HTTP ' + res.status);
    } catch (ghErr) {
      console.warn('GitHub Raw fetch failed, falling back to local news.json:', ghErr.message);
      res = await fetch(localUrl);
      if (!res.ok) throw new Error('Local news.json HTTP ' + res.status);
    }
    const data = await res.json();
    if (Array.isArray(data) && data.length > 0) {
      allNews = data;
      await saveNewsToDB(allNews);
      renderFeed();
      syncStatusEl.textContent = 'ONLINE // REAL-TIME FEED ACTIVE';
      if (allNews[0] && allNews[0].timestamp) {
        lastUpdatedDisplayEl.textContent = 'UPDATED ' + new Date(allNews[0].timestamp).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
      }
    } else {
      syncStatusEl.textContent = 'OFFLINE // SERVING LOCAL CACHE';
    }
  } catch (err) {
    console.warn('Network fetch error, running offline:', err);
    syncStatusEl.textContent = 'OFFLINE // SERVING LOCAL CACHE';
  } finally {
    if (isManual) {
      setTimeout(function() { document.getElementById('refreshIcon').classList.remove('animate-spin'); }, 500);
    }
  }
}

async function fetchJsonWithFallback(filename) {
  const ghUrl = 'https://raw.githubusercontent.com/nengpk5/hermes-radar-demo/master/public/data/' + filename + '?t=' + Date.now();
  const localUrl = './data/' + filename + '?t=' + Date.now();
  try {
    const res = await fetch(ghUrl);
    if (res.ok) return await res.json();
  } catch { /* fallthrough */ }
  const localRes = await fetch(localUrl);
  if (!localRes.ok) throw new Error('HTTP ' + localRes.status);
  return await localRes.json();
}

function renderDailyBrief(brief) {
  if (!brief || !brief.headline_th) return;
  const card = document.getElementById('dailyBriefCard');
  const dateEl = document.getElementById('dailyBriefDate');
  const headlineEl = document.getElementById('dailyBriefHeadline');
  const trendEl = document.getElementById('dailyBriefTrend');
  const bodyEl = document.getElementById('dailyBriefBody');
  if (!card || !bodyEl) return;
  dateEl.textContent = brief.date_th || '';
  headlineEl.textContent = brief.headline_th;
  trendEl.textContent = brief.trend_th || '';
  const stories = Array.isArray(brief.top_stories) ? brief.top_stories : [];
  bodyEl.innerHTML = stories.map(function(s, idx) {
    return '<div class="p-3 rounded-xl bg-black/35 border border-white/10 hover:border-emerald-400/40 transition-colors space-y-1">' +
      '<div class="flex items-center justify-between gap-2">' +
      '<a href="' + s.url + '" target="_blank" rel="noopener noreferrer" class="text-xs md:text-sm font-bold text-emerald-300 hover:underline">' + (idx + 1) + '. ' + escapeHtml(s.title_th) + '</a>' +
      '<span class="font-mono text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-gray-300 shrink-0">' + escapeHtml(s.vendor || 'AI') + '</span>' +
      '</div>' +
      '<p class="text-xs text-gray-300/90 leading-relaxed">' + escapeHtml(s.why_it_matters || '') + '</p>' +
      '</div>';
  }).join('');
  card.classList.remove('hidden');
}

function renderWeekly(report) {
  if (!report || !report.executive_summary_th) return;
  const btn = document.getElementById('weeklyBtn');
  const periodEl = document.getElementById('weeklyPeriod');
  const periodSubEl = document.getElementById('weeklyPeriodSub');
  const contentEl = document.getElementById('weeklyBody');
  if (!btn || !contentEl) return;
  periodEl.textContent = report.period_th || 'สรุปภาพรวมรายสัปดาห์';
  if (periodSubEl) periodSubEl.textContent = 'วิเคราะห์จาก ' + report.items_analyzed + ' ข่าวล่าสุด';
  contentEl.innerHTML = '<div class="p-4 rounded-xl bg-gradient-to-r from-cyan-950/50 to-emerald-950/40 border border-cyan-400/30 text-xs md:text-sm text-gray-100 leading-relaxed">' + escapeHtml(report.executive_summary_th) + '</div>';
  if (report.top_5_hot && report.top_5_hot.length > 0) {
    contentEl.innerHTML += '<h3 class="font-mono text-[11px] font-bold uppercase tracking-widest text-emerald-300 mt-6 mb-3">🔥 Top 5 ข่าวร้อนแรงสัปดาห์นี้</h3>';
    contentEl.innerHTML += report.top_5_hot.map(function(item, i) {
      var levelClass = item.heat_level >= 4 ? 'bg-rose-500/20 text-rose-200 border-rose-400/40' : item.heat_level >= 3 ? 'bg-amber-500/20 text-amber-200 border-amber-400/40' : 'bg-emerald-500/15 text-emerald-200 border-emerald-400/30';
      var heatBar = '';
      for (var j = 1; j <= 5; j++) heatBar += '<span class="w-[2.5px] rounded-full ' + (j <= item.heat_level ? 'bg-emerald-400' : 'bg-gray-700/60') + '" style="height:' + (4 + j * 1.6) + 'px"></span>';
      return '<div class="p-3 rounded-xl bg-black/35 border border-white/10 hover:border-emerald-400/30 transition-colors space-y-2 mb-3">' +
        '<div class="flex items-center justify-between gap-2">' +
        '<div class="flex items-center gap-2 text-xs"><span class="font-bold text-white">' + (i + 1) + '. ' + escapeHtml(item.title_th) + '</span><span class="font-mono text-[10px] ' + levelClass + ' px-2 py-0.5 rounded-full border">' + item.heat_score + '/100 <span class="inline-flex items-end gap-[2px] h-3 ml-2">' + heatBar + '</span></span></div>' +
        '<a href="' + escapeHtml(item.url) + '" target="_blank" rel="noopener noreferrer" class="text-emerald-400 hover:text-emerald-300 text-xs underline underline-offset-4">อ่านต้นฉบับ</a>' +
        '</div>' +
        '<p class="text-xs text-gray-300/90 leading-relaxed">' + escapeHtml(item.summary_th || '') + '</p>' +
        '<div class="flex items-center gap-2 mt-2"><span class="font-mono text-[10px] text-gray-500">' + escapeHtml(item.vendor || 'AI') + '</span><span class="font-mono text-[10px] bg-violet-900/30 text-violet-300 px-2 py-0.5 rounded-full border border-violet-400/30">' + escapeHtml(item.tag || 'LLM') + '</span></div>' +
        '</div>';
    }).join('');
  }
  if (report.trends_th && report.trends_th.length > 0) {
    contentEl.innerHTML += '<h3 class="font-mono text-[11px] font-bold uppercase tracking-widest text-cyan-300 mt-6 mb-3">📈 เทรนด์มาแรง</h3>';
    contentEl.innerHTML += report.trends_th.map(function(t) {
      return '<div class="p-3 rounded-xl bg-black/35 border border-white/10 hover:border-cyan-400/30 transition-colors"><p class="text-xs text-gray-300 leading-relaxed">' + escapeHtml(t) + '</p></div>';
    }).join('');
  }
  if (report.one_min_summary_th) {
    contentEl.innerHTML += '<div class="mt-6 p-4 rounded-xl bg-green-900/20 border border-emerald-500/30"><p class="font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-400 mb-1">อ่านจบใน 1 นาที</p><p class="text-xs text-emerald-100 leading-relaxed">' + escapeHtml(report.one_min_summary_th) + '</p></div>';
  }
  btn.classList.remove('hidden');
}

async function fetchDigests() {
  try {
    const cachedDaily = localStorage.getItem('ai_radar_daily_brief');
    if (cachedDaily) renderDailyBrief(JSON.parse(cachedDaily));
    const cachedWeekly = localStorage.getItem('ai_radar_weekly_report');
    if (cachedWeekly) renderWeekly(JSON.parse(cachedWeekly));
  } catch (e) {
    console.warn('Cache errors:', e);
  }
  fetchJsonWithFallback('daily_brief.json')
    .then(function(data) { localStorage.setItem('ai_radar_daily_brief', JSON.stringify(data)); renderDailyBrief(data); })
    .catch(function() {})
    .then(function() {
      return fetchJsonWithFallback('weekly.json');
    })
    .then(function(data) { localStorage.setItem('ai_radar_weekly_report', JSON.stringify(data)); renderWeekly(data); })
    .catch(function() {});
}

function registerSW() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function() {
      navigator.serviceWorker.register('./sw.js').catch(function(err) { console.warn('SW registration failed:', err); });
    });
  }
}

async function init() {
  setupListeners();
  registerSW();
  const cached = await getCachedNewsFromDB();
  if (cached && cached.length > 0) {
    allNews = cached;
    syncStatusEl.textContent = 'CACHE LOADED // SYNCING...';
    renderFeed();
  }
  fetchLatestNews(false);
  fetchDigests();
}

document.addEventListener('DOMContentLoaded', init);