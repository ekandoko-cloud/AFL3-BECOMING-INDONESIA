/* Main interactive script
   Implements: smooth PJAX navigation, dark theme, Lenis smooth scroll,
   cards/carousels/accordions, counters, and filters.
*/

document.documentElement.classList.add('js-loaded');

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const PAGE_ORDER = ['index.html', 'sejarah.html', 'kisah.html', 'dampak.html', 'sumber.html'];

const pageCache = new Map();
let pjaxBusy = false;
let globalsBound = false;
let cursorLoopStarted = false;
let activeFadeObserver = null;
let activeNumberObserver = null;
let carouselTimers = [];

let progressEl = null;
let backToTopEl = null;
let themeToggleEl = null;
let navToggleEl = null;
let navLinksEl = null;
let filterBarEl = null;
let filterGridEl = null;

let lenis = null;
if (window.Lenis) {
  lenis = new Lenis({ duration: 1.1, easing: t => Math.min(1, 1.001 - Math.pow(2, -10 * t)) });
  function raf(time) { lenis.raf(time); requestAnimationFrame(raf); }
  requestAnimationFrame(raf);
}

function normalizePageName(pathname) {
  const cleaned = (pathname || '').replace(/\\/g, '/');
  const raw = cleaned.split('/').pop() || 'index.html';
  return raw ? raw.toLowerCase() : 'index.html';
}

function pageNameFromUrl(urlLike) {
  const url = new URL(urlLike, window.location.href);
  const pathname = url.pathname.replace(/\\/g, '/');
  if (!pathname || pathname.endsWith('/')) return 'index.html';
  return normalizePageName(pathname);
}

function isSameDocumentUrl(a, b) {
  return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;
}

function pageIndexOf(pageName) {
  const index = PAGE_ORDER.indexOf(pageName);
  return index >= 0 ? index : null;
}

function resolveTransitionDirection(fromUrl, toUrl) {
  const fromIndex = pageIndexOf(pageNameFromUrl(fromUrl));
  const toIndex = pageIndexOf(pageNameFromUrl(toUrl));
  if (fromIndex !== null && toIndex !== null && fromIndex !== toIndex) {
    return toIndex > fromIndex ? 'right' : 'left';
  }
  return 'right';
}

function isInternalPageLink(anchor) {
  const href = anchor.getAttribute('href');
  if (!href || href.startsWith('#')) return false;
  if (/^(mailto:|tel:|javascript:)/i.test(href)) return false;
  if (anchor.hasAttribute('download')) return false;
  if ((anchor.getAttribute('target') || '').toLowerCase() === '_blank') return false;

  const url = new URL(href, window.location.href);
  if (url.origin !== window.location.origin) return false;

  const current = new URL(window.location.href);
  if (url.pathname === current.pathname && url.search === current.search) {
    return false;
  }

  return /\.html?$/i.test(url.pathname) || url.pathname === '/' || url.pathname.endsWith('/');
}

function clearTransitionClasses() {
  document.body.classList.remove(
    'page-swap-out-left',
    'page-swap-out-right',
    'page-swap-enter-left',
    'page-swap-enter-right'
  );
}

function applyTheme(dark) {
  document.documentElement.classList.toggle('dark', !!dark);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  localStorage.setItem('darkMode', !!dark);
  if (themeToggleEl) themeToggleEl.textContent = dark ? '☀️' : '🌙';
}

function updateBackToTopPosition() {
  // Keep the button fixed by CSS only, matching the desktop behavior.
  // No per-scroll repositioning is needed here.
}

function onScrollUpdate() {
  const scrollY = window.scrollY || document.documentElement.scrollTop;
  const maxScroll = Math.max(1, document.body.scrollHeight - window.innerHeight);
  const pct = (scrollY / maxScroll) * 100;
  if (progressEl) progressEl.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  if (backToTopEl) backToTopEl.classList.toggle('visible', scrollY > 400);
}

function revealSourceCardFromTarget(target) {
  const card = target.closest('.source-card');
  if (!card) return;
  const header = card.querySelector('.source-card-header');
  const body = card.querySelector('.source-card-body');
  if (!header || !body || body.classList.contains('open')) return;
  body.classList.add('open');
  const icon = header.querySelector('.toggle-icon');
  if (icon) icon.textContent = '▲';
}

function getStickyOffset() {
  const nav = document.querySelector('.navbar');
  if (!nav) return 16;
  return Math.max(16, Math.ceil(nav.getBoundingClientRect().height) + 16);
}

function animateNumber(el, to) {
  const start = 0;
  const duration = 1200;
  const startTs = performance.now();

  function step(ts) {
    const p = Math.min(1, (ts - startTs) / duration);
    const v = Math.floor(start + (to - start) * p);
    el.textContent = new Intl.NumberFormat('id-ID').format(v);
    if (p < 1) requestAnimationFrame(step);
  }

  requestAnimationFrame(step);
}

function setupFadeObserver() {
  activeFadeObserver?.disconnect();
  activeFadeObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) entry.target.classList.add('visible');
    });
  }, { threshold: 0.1 });

  document.querySelectorAll('.fade-in').forEach(el => activeFadeObserver.observe(el));
}

function setupNumberObserver() {
  activeNumberObserver?.disconnect();
  const nums = document.querySelectorAll('.stat-num');
  activeNumberObserver = new IntersectionObserver((entries, observer) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      const el = entry.target;
      const raw = (el.dataset.target || el.textContent || '').toString();
      const parsed = parseFloat(raw.replace(/[^0-9\-,\.]/g, '')) || 0;
      animateNumber(el, parsed);
      observer.unobserve(el);
    });
  }, { threshold: 0.4 });

  nums.forEach(n => activeNumberObserver.observe(n));
}

function setupCarousels() {
  // clear any existing timers
  carouselTimers.forEach(clearInterval);
  carouselTimers = [];

  document.querySelectorAll('.carousel-wrap').forEach(wrap => {
    const track = wrap.querySelector('.carousel-track');
    const slides = wrap.querySelectorAll('.carousel-slide');
    if (!track || !slides.length) return;

    // There may be a .carousel-dots group inside each slide (markup duplicates).
    // Use the first dot-group as the authoritative set, but keep all groups in sync
    const dotGroups = wrap.querySelectorAll('.carousel-dots');
    const primaryDots = dotGroups[0] ? Array.from(dotGroups[0].querySelectorAll('.carousel-dot')) : [];

    let cur = 0;
    let autoTimer = null;

    const updateDots = (index) => {
      dotGroups.forEach(group => {
        const groupDots = Array.from(group.querySelectorAll('.carousel-dot'));
        groupDots.forEach((d, i) => d.classList.toggle('active', i === index));
      });
    };

    const go = (n, { restartTimer = true } = {}) => {
      cur = ((n % slides.length) + slides.length) % slides.length;
      track.style.transform = `translateX(-${cur * 100}%)`;
      updateDots(cur);

      // restart auto-advance when user interacts
      if (restartTimer) {
        if (autoTimer) clearInterval(autoTimer);
        autoTimer = window.setInterval(() => go(cur + 1, { restartTimer: false }), 6000);
      }
    };

    // Bind prev/next buttons (there might be one set per slide); all should control the same index
    wrap.querySelectorAll('.carousel-prev').forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); go(cur - 1); }));
    wrap.querySelectorAll('.carousel-next').forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); go(cur + 1); }));

    // Bind primary dots (if present)
    primaryDots.forEach((dot, i) => {
      dot.addEventListener('click', (e) => { e.preventDefault(); go(i); });
    });

    // initialize
    go(0);
    autoTimer = window.setInterval(() => go(cur + 1, { restartTimer: false }), 6000);
    carouselTimers.push(autoTimer);
  });
}

function setupAccordionAndSources() {
  document.querySelectorAll('.accordion-header').forEach(header => {
    header.onclick = () => {
      const body = header.nextElementSibling;
      if (!body) return;
      const isOpen = header.classList.contains('open');
      header.closest('.accordion-item')?.closest('.accordion-list')?.querySelectorAll('.accordion-header').forEach(other => {
        other.classList.remove('open');
        other.nextElementSibling?.classList.remove('open');
      });
      if (!isOpen) {
        header.classList.add('open');
        body.classList.add('open');
      }
    };
  });

  document.querySelectorAll('.source-card-header').forEach(header => {
    header.onclick = () => {
      const body = header.nextElementSibling;
      if (!body) return;
      body.classList.toggle('open');
      const icon = header.querySelector('.toggle-icon');
      if (icon) icon.textContent = body.classList.contains('open') ? '▲' : '▼';
    };
  });
}

function applyKisahFilter(filter, sourceBtn) {
  if (!filterBarEl || !filterGridEl) return;
  const activeFilter = filter || 'all';

  filterBarEl.querySelectorAll('.filter-btn').forEach(button => {
    const active = button === sourceBtn || button.dataset.filter === activeFilter;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  filterGridEl.querySelectorAll('[data-cat]').forEach(item => {
    const show = activeFilter === 'all' || item.dataset.cat === activeFilter;
    item.hidden = !show;
    item.style.display = show ? '' : 'none';
  });
}

window.applyKisahFilter = applyKisahFilter;

function setupFilters() {
  filterBarEl = document.querySelector('.filter-bar');
  filterGridEl = filterBarEl?.nextElementSibling || null;

  if (!filterBarEl || !filterGridEl) return;

  filterBarEl.onclick = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const btn = target?.closest('.filter-btn');
    if (!btn) return;
    event.preventDefault();
    applyKisahFilter(btn.dataset.filter, btn);
  };
}

function setupCurrentPage() {
  activeFadeObserver?.disconnect();
  activeNumberObserver?.disconnect();
  carouselTimers.forEach(clearInterval);
  carouselTimers = [];

  themeToggleEl = document.getElementById('theme-toggle');
  backToTopEl = document.getElementById('back-to-top');
  progressEl = document.querySelector('.reading-progress');
  navToggleEl = document.querySelector('.nav-toggle');
  navLinksEl = document.querySelector('.nav-links');

  if (themeToggleEl) {
    themeToggleEl.onclick = () => applyTheme(!document.documentElement.classList.contains('dark'));
  }

  if (backToTopEl) {
    backToTopEl.type = 'button';
    backToTopEl.onclick = (event) => {
      event.preventDefault();
      const isTouchDevice = window.matchMedia('(pointer: coarse), (max-width: 680px)').matches;
      const immediateScroll = prefersReducedMotion || isTouchDevice;
      if (lenis && typeof lenis.scrollTo === 'function') {
        lenis.scrollTo(0, { immediate: immediateScroll });
      } else {
        window.scrollTo({ top: 0, behavior: immediateScroll ? 'auto' : 'smooth' });
      }
      onScrollUpdate();
    };
  }

  if (navToggleEl && navLinksEl) {
    navToggleEl.onclick = () => navLinksEl.classList.toggle('open');
  }

  document.querySelectorAll('.nav-links a').forEach(anchor => {
    const href = anchor.getAttribute('href');
    const currentPage = pageNameFromUrl(window.location.href);
    const targetPage = href ? pageNameFromUrl(href) : 'index.html';
    const isHome = href === 'index.html' && currentPage === 'index.html';
    const isMatch = targetPage === currentPage;
    anchor.classList.toggle('active', isHome || isMatch);
    if (isHome || isMatch) anchor.setAttribute('aria-current', 'page');
    else anchor.removeAttribute('aria-current');
  });

  setupFadeObserver();
  setupNumberObserver();
  setupCarousels();
  setupAccordionAndSources();
  setupFilters();
  onScrollUpdate();

  if (themeToggleEl) {
    const saved = localStorage.getItem('darkMode');
    if (saved === null && !document.documentElement.classList.contains('dark')) {
      applyTheme(false);
    } else if (saved !== null) {
      applyTheme(saved === 'true');
    }
  }
}

function schedulePrefetch(urlLike) {
  const url = new URL(urlLike, window.location.href);
  if (url.origin !== window.location.origin) return;
  if (!/\.html?$/i.test(url.pathname) && url.pathname !== '/' && !url.pathname.endsWith('/')) return;

  const key = `${url.origin}${url.pathname}${url.search}`;
  if (pageCache.has(key)) return;

  const promise = fetch(url.href, { credentials: 'same-origin' })
    .then(async response => {
      if (!response.ok) throw new Error(`Failed to prefetch ${key}`);
      return response.text();
    })
    .catch(error => {
      pageCache.delete(key);
      throw error;
    });

  pageCache.set(key, promise);
}

function prefetchKnownLinks() {
  document.querySelectorAll('a[href]').forEach(anchor => {
    if (!isInternalPageLink(anchor)) return;
    schedulePrefetch(anchor.href || anchor.getAttribute('href'));
  });
}

function bindGlobalListeners() {
  if (globalsBound) return;
  globalsBound = true;

  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

  window.addEventListener('scroll', onScrollUpdate, { passive: true });
  window.addEventListener('popstate', () => {
    navigateTo(window.location.href, { pushState: false, force: true });
  });

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const anchor = target.closest('a[href]');
    if (!anchor) return;
    if (event.defaultPrevented) return;
    if (event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const rawHref = anchor.getAttribute('href') || '';
    const resolvedUrl = new URL(rawHref, window.location.href);
    const currentUrl = new URL(window.location.href);
    if (resolvedUrl.hash && isSameDocumentUrl(resolvedUrl, currentUrl)) {
      event.preventDefault();
      history.pushState({ pjax: true }, '', resolvedUrl.pathname + resolvedUrl.search + resolvedUrl.hash);
      scrollToDestination(resolvedUrl.hash);
      return;
    }

    if (!isInternalPageLink(anchor)) return;

    event.preventDefault();
    navigateTo(rawHref, { pushState: true });
  });

  document.addEventListener('pointerover', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest('a[href]');
    if (!anchor || !isInternalPageLink(anchor)) return;
    schedulePrefetch(anchor.getAttribute('href'));
  }, true);

  document.addEventListener('focusin', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest('a[href]');
    if (!anchor || !isInternalPageLink(anchor)) return;
    schedulePrefetch(anchor.getAttribute('href'));
  }, true);

  document.addEventListener('mouseover', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest('a[href]');
    if (!anchor || !isInternalPageLink(anchor)) return;
    schedulePrefetch(anchor.getAttribute('href'));
  }, true);

  if (!cursorLoopStarted) {
    cursorLoopStarted = true;
  }
}

function extractPageShell(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const bodyClone = doc.body.cloneNode(true);
  bodyClone.querySelectorAll('script').forEach(script => script.remove());
  return {
    title: doc.title || document.title,
    bodyHTML: bodyClone.innerHTML,
  };
}

async function fetchPageHtml(urlLike) {
  const url = new URL(urlLike, window.location.href);
  const key = `${url.origin}${url.pathname}${url.search}`;
  if (!pageCache.has(key)) {
    const request = fetch(url.href, { credentials: 'same-origin' })
      .then(async response => {
        if (!response.ok) throw new Error(`Failed to fetch ${key}`);
        return response.text();
      })
      .catch(error => {
        pageCache.delete(key);
        throw error;
      });
    pageCache.set(key, request);
  }
  return pageCache.get(key);
}

function replaceBodyContent(html) {
  document.body.innerHTML = html;
}

function cleanupPageBindings() {
  activeFadeObserver?.disconnect();
  activeFadeObserver = null;
  activeNumberObserver?.disconnect();
  activeNumberObserver = null;
  carouselTimers.forEach(clearInterval);
  carouselTimers = [];
  progressEl = null;
  backToTopEl = null;
  themeToggleEl = null;
  navToggleEl = null;
  navLinksEl = null;
  filterBarEl = null;
  filterGridEl = null;
  cursorCanvas = null;
  cursorCtx = null;
  cursorParticles = [];
  clearTransitionClasses();
}

function scrollToDestination(hash) {
  requestAnimationFrame(() => {
    if (hash) {
      const target = document.getElementById(hash.replace(/^#/, ''));
      if (target) {
        revealSourceCardFromTarget(target);
        const top = target.getBoundingClientRect().top + window.pageYOffset - getStickyOffset();
        window.scrollTo({ top: Math.max(0, top), behavior: prefersReducedMotion ? 'auto' : 'smooth' });
      } else {
        window.scrollTo(0, 0);
      }
    } else {
      window.scrollTo(0, 0);
    }
    onScrollUpdate();
  });
}

async function navigateTo(urlLike, { pushState = true, force = false } = {}) {
  const dest = new URL(urlLike, window.location.href);
  const current = new URL(window.location.href);
  const sameDocument = isSameDocumentUrl(dest, current);
  if (!force && sameDocument) {
    if (pushState) {
      history.pushState({ pjax: true }, '', dest.pathname + dest.search + dest.hash);
    }
    scrollToDestination(dest.hash);
    return;
  }

  if (pjaxBusy) return;
  pjaxBusy = true;
  const skipSwapAnimation = !!dest.hash;

  const direction = resolveTransitionDirection(window.location.href, dest.href);
  const outClass = direction === 'left' ? 'page-swap-out-left' : 'page-swap-out-right';
  const enterClass = direction === 'left' ? 'page-swap-enter-left' : 'page-swap-enter-right';

  if (!prefersReducedMotion && !skipSwapAnimation) {
    clearTransitionClasses();
    document.body.classList.add(outClass);
  }

  try {
    const html = await fetchPageHtml(dest.href);
    const { title, bodyHTML } = extractPageShell(html);

    cleanupPageBindings();
    replaceBodyContent(bodyHTML);
    document.title = title;

    if (pushState) {
      history.pushState({ pjax: true }, '', dest.pathname + dest.search + dest.hash);
    }

    setupCurrentPage();

    if (!prefersReducedMotion && !skipSwapAnimation) {
      clearTransitionClasses();
      document.body.classList.add(enterClass);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          clearTransitionClasses();
        });
      });
    }

    scrollToDestination(dest.hash);
    schedulePrefetch(dest.href);
    prefetchKnownLinks();
  } catch (error) {
    console.error('PJAX navigation failed, falling back to full load.', error);
    window.location.href = dest.href;
    return;
  } finally {
    pjaxBusy = false;
  }
}

bindGlobalListeners();
setupCurrentPage();
prefetchKnownLinks();
