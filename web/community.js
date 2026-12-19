/* Community gallery. Reads data/*.json produced by scripts/build_site.py; never computes or edits scores.
 * Live rankings come from validate_indices.cjs (web/custom-index.js) at build time. giscus loads only in a detail view. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const SITE = JSON.parse($('site-config').textContent);
  const mark = $('aa-mark');
  const favicon = document.createElement('link');
  favicon.rel = 'icon'; favicon.href = mark.src; document.head.append(favicon);
  const footerMark = document.querySelector('.method-mark');
  if (footerMark) footerMark.innerHTML = `<img src="${mark.src}" alt="AA sliding rheostat mark" width="48" height="44">`;

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const HALL_SIZE = 5;  // places listed per finished week and month
  // Tabs pick the like window; inside every window, equal likes show the newest index first.
  const SORTS = {
    week: {window: 'week', note: 'Likes this week'},
    month: {window: 'month', note: 'Likes this month'},
    all: {window: 'all_time', note: 'All likes'},
    newest: {window: null, note: 'Most recently published first'},
  };
  let sort = 'week';
  let pendingLikeJump = false;
  const scrollToLikes = () => document.querySelector('.discussion-block')?.scrollIntoView({behavior: 'smooth', block: 'start'});
  const giscusReady = Boolean(SITE.giscus && SITE.giscus.repo_id && SITE.giscus.category_id && !/^TODO/.test(SITE.giscus.repo_id) && !/^TODO/.test(SITE.giscus.category_id));
  let catalog = {indices: []}, likes = {indices: {}, windows: {}}, boards = {weekly: [], monthly: []};
  let toastTimer;

  function toast(message) {
    $('toast').textContent = message; $('toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2400);
  }
  async function load(url, fallback) {
    try {
      const response = await fetch(url, {cache: 'no-cache'});
      if (!response.ok) return fallback;
      return await response.json();
    } catch (_) { return fallback; }
  }
  const likeCount = (slug, window) => (window && likes.indices?.[slug]?.[window]) || 0;
  const created = index => index.created_at || '';
  const byNewest = (a, b) => created(b).localeCompare(created(a)) || a.slug.localeCompare(b.slug);
  function sorted() {
    const window = SORTS[sort].window;
    if (!window) return [...catalog.indices].sort(byNewest);
    return [...catalog.indices].sort((a, b) => likeCount(b.slug, window) - likeCount(a.slug, window) || byNewest(a, b));
  }
  function logo(row) {
    const brand = window.AABrands.forModel(row);
    return brand.data_uri ? `<span class="provider-logo" title="${escape(brand.name)}"><img src="${brand.data_uri}" alt="${escape(brand.name)} logo" width="22" height="22"></span>`
      : '<span class="provider-logo provider-unverified" aria-hidden="true"><span>◇</span></span>';
  }
  const brandStyle = row => { const brand = window.AABrands.forModel(row); return `--provider-color:${brand.color};--provider-tint:${brand.tint}`; };
  const indexLink = slug => `#index=${encodeURIComponent(slug)}`;
  const builderLink = index => `../#${new URLSearchParams({weights: index.weights.map(entry => `${entry.benchmark_id}:${entry.weight_percent}`).join(','), title: index.title})}`;
  const authorLink = author => `<a class="index-author" href="https://github.com/${encodeURIComponent(author)}" target="_blank" rel="noopener noreferrer">@${escape(author)}</a>`;
  const builtWith = index => `<span class="index-badge">${index.built_with === 'weight' ? 'Built by weight' : 'Built by ranking'}</span>`;
  const driftBadge = index => index.drifted ? '<span class="index-badge drift" title="Benchmark data was updated after publication, so the ranking was recalculated and is now different.">Ranking changed since publication</span>' : '';
  const likeBadge = (slug, window) => `<span class="like-count" title="👍 reactions on the index discussion">👍 ${likeCount(slug, window || 'all_time')}</span>`;
  // Hugging Face-style split control: the action ("Like") and the number are separate parts.
  const likeControl = (slug, window, size = '') => {
    const n = likeCount(slug, window || 'all_time');
    const scope = {week: 'this week', month: 'this month'}[window] || 'in total';
    return `<span class="like-split ${size}"><a class="like-split-action" href="${indexLink(slug)}" data-like-slug="${escape(slug)}"><span aria-hidden="true">👍</span> Like</a><span class="like-split-count" title="${n} ${n === 1 ? 'like' : 'likes'} ${scope}" aria-label="${n} likes ${scope}">${n}</span></span>`;
  };

  // Gallery rows show the release name; the full configuration name stays in the tooltip.
  function displayName(row) {
    return row.foundation_name || String(row.name || row.id).replace(/ \(source-published settings\)$/, '');
  }
  // A card is a thumbnail of the exported report: provider-colored bars on a fixed 0–100 scale.
  const SPARK_MAX_BARS = 10, SPARK_HEIGHT = 96;
  function sparkHTML(index) {
    const rows = index.live_ranking || [];
    const shown = rows.slice(0, SPARK_MAX_BARS);
    const label = shown.map(row => `${row.rank}. ${displayName(row)} ${row.score.toFixed(1)}`).join(', ');
    const bars = shown.map(row => {
      const height = Math.max(2, Math.round(SPARK_HEIGHT * Math.min(100, Math.max(0, row.score)) / 100));
      return `<div class="spark-col" style="${brandStyle(row)}" title="${escape(`${row.rank}. ${displayName(row)} · ${row.score.toFixed(1)}`)}"><span class="spark-score">${row.score.toFixed(0)}</span><i style="height:${height}px"></i>${logo(row)}</div>`;
    }).join('');
    const more = rows.length > shown.length ? `<span class="spark-more">+${rows.length - shown.length}</span>` : '';
    return `<div class="index-spark" role="img" aria-label="${escape(`Ranking: ${label}`)}">${bars}${more}</div>`;
  }
  function cardHTML(index) {
    const leader = (index.live_ranking || [])[0];
    const meta = `by ${authorLink(index.author)} <span class="index-meta-sep">·</span> ${index.weights.length} benchmark${index.weights.length === 1 ? '' : 's'} ${driftBadge(index)}`;
    return `<article class="index-card" data-slug="${escape(index.slug)}"><div class="index-card-head"><h3><a href="${indexLink(index.slug)}" data-open-index="${escape(index.slug)}">${escape(index.title)}</a></h3>${likeControl(index.slug, SORTS[sort].window || 'all_time')}</div><p class="index-meta">${meta}</p>${sparkHTML(index)}${leader ? `<p class="index-leader">#1 <strong>${escape(displayName(leader))}</strong></p>` : ''}</article>`;
  }


  function renderList() {
    const updated = likes.generated_at ? ` · likes updated ${likes.generated_at.slice(0, 10)}` : ' · likes are counted once a day';
    for (const button of document.querySelectorAll('[data-sort]')) button.setAttribute('aria-pressed', String(button.dataset.sort === sort));
    const windows = likes.windows || {}, key = {week: windows.week?.key, month: windows.month?.key}[sort];
    $('sort-note').textContent = sort === 'newest' ? SORTS.newest.note : `${SORTS[sort].note}${key ? ` (${key})` : ''}, most liked first; ties show the newest first${updated}`;
    $('index-list').innerHTML = catalog.indices.length ? sorted().map(cardHTML).join('') : '<p class="community-empty">No indices published yet. Build one and use “Publish index”.</p>';
  }

  function renderHall() {
    const place = entry => {
      const known = catalog.indices.some(index => index.slug === entry.slug);
      const title = escape(entry.title || entry.slug);
      return `<li>${known ? `<a href="${indexLink(entry.slug)}">${title}</a>` : `<span>${title}</span>`}${entry.author ? ` <small>by @${escape(entry.author)}</small>` : ''}<span class="like-count">👍 ${entry.likes}</span></li>`;
    };
    const block = (kind, title, archives) => `<div class="hall-column"><h3>${title}</h3>${archives.length ? archives.map(archive => {
      const top = (archive.top || []).slice(0, HALL_SIZE);
      return `<div class="hall-period-block" data-period="${escape(archive.period)}"><p class="hall-period">${escape(archive.period)}</p>${top.length ? `<ol class="hall-list">${top.map(place).join('')}</ol>` : '<p class="community-empty">No likes</p>'}</div>`;
    }).join('') : `<p class="community-empty">No finished ${kind} with likes yet.</p>`}</div>`;
    // All-time is a live standing (not an archive), so it has a single list instead of periods.
    const allTime = (likes.top?.all_time || []).slice(0, HALL_SIZE).map(entry => {
      const index = catalog.indices.find(item => item.slug === entry.slug);
      return {...entry, title: entry.title || index?.title, author: entry.author || index?.author};
    });
    const allTimeBlock = `<div class="hall-column"><h3>Top ${HALL_SIZE} of all time</h3>${allTime.length ? `<div class="hall-period-block" data-period="all-time"><p class="hall-period">ALL LIKES SO FAR</p><ol class="hall-list">${allTime.map(place).join('')}</ol></div>` : '<p class="community-empty">No likes yet.</p>'}</div>`;
    $('hall-content').innerHTML = block('weeks', `Top ${HALL_SIZE} of the week`, boards.weekly || []) + block('months', `Top ${HALL_SIZE} of the month`, boards.monthly || []) + allTimeBlock;
  }


  // The ranking uses the exact report drawn by the builder (web/chart.js), fed with this index's slice of the catalog.
  function reportAnswer(index) {
    const actual = (index.live_ranking || []).map(row => ({id: row.id, name: row.name, score: row.score, rank: row.rank}));
    const weights = index.weights.map(entry => ({benchmarkId: entry.benchmark_id, name: entry.name, weightPercent: entry.weight_percent, weight: entry.weight_percent / 100}));
    if (index.built_with === 'weight') return {actual, weights, rankingMode: 'benchmarks', weightSource: 'manual', realized: true, margin: null};
    return {actual, weights, rankingMode: 'full', weightSource: 'program', targetRanking: index.submitted_ranking, freeModelIds: [],
      realized: !index.drifted, margin: null};
  }
  function rankingChartHTML(index) {
    let svg = '';
    try { svg = window.AAChart.createReport(reportAnswer(index), index.report_data, {title: index.title, theme: 'editorial'}).svg; }
    catch (error) { console.error(error); }
    return `<section class="detail-section detail-report-section"><h3>Current results</h3><p class="section-note">Recalculated automatically whenever benchmark data is updated${catalog.as_of_date ? ` · data as of ${escape(catalog.as_of_date)}` : ''}. The recipe below never changes; only the scores behind it do.</p><div class="detail-report">${svg || '<p class="community-empty">This chart could not be drawn.</p>'}</div></section>`;
  }

  // How the index is composed: weight per domain and per ability/method, then every ingredient with its tags and source.
  const SEGMENT_COLORS = ['#b54c2e', '#58705b', '#4e6594', '#c08a3e', '#8b6aa5', '#2f7f86', '#a6566f', '#7a8a3a', '#6f7f99', '#b7ab87'];
  function shares(weights, dimension) {
    const totals = new Map();
    for (const entry of weights) {
      const tags = (entry.tags || []).filter(tag => tag.dimension === dimension);
      const labels = tags.length ? tags.map(tag => tag.label) : ['General'];
      for (const label of labels) totals.set(label, (totals.get(label) || 0) + entry.weight_percent / labels.length);
    }
    return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }
  function shareBarHTML(title, parts) {
    const pct = value => `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
    const segments = parts.map(([label, value], i) => `<i style="width:${value}%;background:${SEGMENT_COLORS[i % SEGMENT_COLORS.length]}" title="${escape(`${label} ${pct(value)}`)}"></i>`).join('');
    const legend = parts.map(([label, value], i) => `<li><span class="legend-swatch" style="background:${SEGMENT_COLORS[i % SEGMENT_COLORS.length]}"></span>${escape(label)} <b>${pct(value)}</b></li>`).join('');
    return `<div class="share-block"><p class="share-title">${title}</p><div class="share-bar" role="img" aria-label="${escape(title + ': ' + parts.map(([l, v]) => `${l} ${pct(v)}`).join(', '))}">${segments}</div><ul class="share-legend">${legend}</ul></div>`;
  }
  // Short, readable licence names; unknown or free-text notes are not shown to visitors.
  function licenseLabel(license) {
    const text = String(license || '').trim();
    const cc = text.match(/creativecommons\.org\/licenses\/([a-z-]+)\/([\d.]+)/i);
    if (cc) return `CC ${cc[1].toUpperCase()} ${cc[2]}`;
    if (!text || /^unknown/i.test(text) || text.length > 24) return '';
    return text;
  }
  function taxonomyHTML(index) {
    const weights = [...index.weights].sort((a, b) => b.weight_percent - a.weight_percent || a.name.localeCompare(b.name));
    const chips = (entry, dimension) => (entry.tags || []).filter(tag => tag.dimension === dimension).map(tag => `<span class="benchmark-tag-chip" data-dimension="${dimension}">${escape(tag.label)}</span>`).join('') || '<span class="tag-none">—</span>';
    const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; } };
    const rows = weights.map(entry => `<tr><td class="ingredient-weight"><b>${entry.weight_percent}%</b><span class="weight-mini"><i style="width:${entry.weight_percent}%"></i></span></td><td class="ingredient-name">${escape(entry.name)}${(entry.attributions || []).map(text => `<small class="ingredient-credit">${escape(text)}</small>`).join('')}<small>${entry.models_scored ? `${entry.models_scored} models scored` : ''}${licenseLabel(entry.license) ? ` · ${escape(licenseLabel(entry.license))}` : ''}</small></td><td>${chips(entry, 'content')}</td><td>${chips(entry, 'method')}</td><td class="ingredient-source">${entry.source_url ? `<a href="${escape(entry.source_url)}" target="_blank" rel="noopener noreferrer">${escape(host(entry.source_url) || 'Source')} ↗</a>` : '—'}${entry.homepage && entry.homepage !== entry.source_url ? `<a href="${escape(entry.homepage)}" target="_blank" rel="noopener noreferrer">Benchmark site ↗</a>` : ''}</td></tr>`).join('');
    return `<section class="detail-section"><h3>The recipe <span>/ ${weights.length} benchmarks</span></h3><p class="section-note">Fixed by the author when the index was published: which benchmarks count and how much.</p><div class="share-grid">${shareBarHTML('By domain', shares(weights, 'content'))}${shareBarHTML('By ability / method', shares(weights, 'method'))}</div><p class="share-note">A benchmark with several tags splits its weight evenly across them.</p><div class="ingredient-table-wrap"><table class="ingredient-table"><thead><tr><th>Weight</th><th>Benchmark</th><th>Domain</th><th>Ability / method</th><th>Source</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }
  function renderDetail(index) {
    const repoUrl = `https://github.com/${SITE.repository}`;
    const discussion = likes.indices?.[index.slug]?.discussion_url;
    $('index-detail').innerHTML = `<div class="panel-heading detail-heading"><div><p class="eyebrow"><a href="#" data-back>← ALL POPULAR INDICES</a></p><h2 id="detail-title">${escape(index.title)}</h2><p class="index-meta">by ${authorLink(index.author)} ${builtWith(index)} ${driftBadge(index)}</p></div><div class="detail-actions">${likeControl(index.slug, 'all_time', 'large')}<a id="open-in-builder" class="primary-button" href="${escape(builderLink(index))}">Open in builder <span aria-hidden="true">→</span></a><a class="secondary-button" href="${repoUrl}/blob/main/indices/${encodeURIComponent(index.slug)}.json" target="_blank" rel="noopener noreferrer">Source JSON <span aria-hidden="true">↗</span></a></div></div>${index.description ? `<p class="detail-description">${escape(index.description)}</p>` : ''}${index.drifted ? `<p class="drift-note">Benchmark data was updated after this index was published, so its ranking changed. At publication the order was ${index.submitted_ranking.map(id => escape(displayName((index.live_ranking || []).find(row => row.id === id) || {id}))).join(' &gt; ')}.</p>` : ''}${rankingChartHTML(index)}${taxonomyHTML(index)}<p class="result-footnote">Each model’s score is the weighted sum of its published benchmark scores on a 0–100 scale, recalculated from the latest data. Missing scores are never filled in.</p><div class="discussion-block"><div class="discussion-heading"><h3>Like and discuss</h3>${discussion ? `<a href="${escape(discussion)}" target="_blank" rel="noopener noreferrer">Open on GitHub ↗</a>` : ''}</div><p class="small-note">A 👍 reaction on this discussion is a like. Weekly and monthly winners enter the Hall of fame.</p><div id="giscus-frame" class="giscus-frame"></div></div>`;
    loadGiscus(index.slug);
    if (pendingLikeJump) { pendingLikeJump = false; requestAnimationFrame(scrollToLikes); }
  }

  function loadGiscus(slug) {
    const frame = $('giscus-frame');
    if (!giscusReady) {
      frame.innerHTML = '<p class="community-empty">Likes and comments open once GitHub Discussions are connected for this site.</p>';
      return;
    }
    const script = document.createElement('script');
    const attributes = {src: 'https://giscus.app/client.js', 'data-repo': SITE.repository, 'data-repo-id': SITE.giscus.repo_id,
      'data-category': SITE.giscus.category, 'data-category-id': SITE.giscus.category_id, 'data-mapping': 'specific',
      'data-term': `aa-index:${slug}`, 'data-strict': '1', 'data-reactions-enabled': '1', 'data-emit-metadata': '0',
      'data-input-position': 'top', 'data-theme': 'light', 'data-lang': 'en', crossorigin: 'anonymous'};
    for (const [key, value] of Object.entries(attributes)) script.setAttribute(key, value);
    script.async = true;
    frame.replaceChildren(script);
  }

  function route() {
    const slug = new URLSearchParams(location.hash.slice(1)).get('index');
    const index = slug && catalog.indices.find(item => item.slug === slug);
    const detail = Boolean(index);
    $('gallery').hidden = detail; $('hall-of-fame').hidden = detail; $('index-detail').hidden = !detail;
    if (detail) { renderDetail(index); $('index-detail').scrollIntoView({block: 'start'}); }
    else {
      $('index-detail').replaceChildren();
      if (slug) toast('That index is not published (yet).');
    }
  }

  document.querySelector('.sort-tabs').addEventListener('click', event => {
    const button = event.target.closest('[data-sort]');
    if (!button) return;
    sort = button.dataset.sort; renderList();
  });
  // The whole card opens the detail view; real links inside it (title, author) keep their own behaviour.
  $('index-list').addEventListener('click', event => {
    const like = event.target.closest('[data-like-slug]');
    if (like) { event.preventDefault(); pendingLikeJump = true; location.hash = indexLink(like.dataset.likeSlug); return; }
    const card = event.target.closest('.index-card');
    if (!card || event.target.closest('a, button')) return;
    location.hash = indexLink(card.dataset.slug);
  });
  $('index-detail').addEventListener('click', event => {
    if (event.target.closest('[data-like-slug]')) { event.preventDefault(); scrollToLikes(); return; }
    if (event.target.closest('[data-back]')) { event.preventDefault(); history.pushState(null, '', location.pathname + location.search); route(); }
  });
  window.addEventListener('hashchange', route);
  window.addEventListener('popstate', route);

  Promise.all([
    load('data/indices.json', {indices: []}), load('data/likes.json', {indices: {}, windows: {}}), load('data/leaderboards.json', {weekly: [], monthly: []}),
  ]).then(([indexData, likeData, boardData]) => {
    catalog = {...indexData, indices: Array.isArray(indexData.indices) ? indexData.indices : []};
    likes = {indices: {}, windows: {}, ...likeData};
    boards = {weekly: [], monthly: [], ...boardData};
    const total = catalog.indices.length, drifted = catalog.indices.filter(index => index.drifted).length;
    $('data-summary').textContent = `${total} published ${total === 1 ? 'index' : 'indices'} · rankings always recalculated from the latest scores${drifted ? ` · ${drifted} changed since publication` : ''}`;
    renderList(); renderHall(); route();
    document.body.dataset.ready = 'true';
  });
  window.AACommunity = {giscusReady};
})();
