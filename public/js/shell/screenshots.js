/**
 * Galería horizontal Scroll-Snap + Lightbox nativo <dialog> para las capturas
 * reales de la aplicación Android en la página de inicio (landing).
 */
export function initScreenshotsShowcase() {
  const carousel = document.getElementById('app-shots-carousel');
  const track = carousel?.querySelector('.app-shots-track');
  const markersNav = carousel?.querySelector('.app-shots-markers');
  const statusEl = document.getElementById('app-shots-status');
  const prevBtn = carousel?.querySelector('[data-shot-dir="previous"]');
  const nextBtn = carousel?.querySelector('[data-shot-dir="next"]');
  const counterEl = document.getElementById('app-shots-counter');

  const dialog = document.getElementById('dialog-screenshot-lightbox');
  const lbImg = document.getElementById('shot-lightbox-img');
  const lbTitle = document.getElementById('shot-lightbox-title');
  const lbDesc = document.getElementById('shot-lightbox-desc');
  const lbPrev = document.getElementById('shot-lightbox-prev');
  const lbNext = document.getElementById('shot-lightbox-next');
  const lbClose = document.getElementById('shot-lightbox-close');

  if (!carousel || !track) return;

  const slides = Array.from(track.querySelectorAll('.app-shot-slide'));
  const total = slides.length;
  if (total === 0) return;

  let activeIndex = 0;
  let lastSettledIndex = 0;
  let pendingTargetIndex = null;
  let scrollRafId = 0;
  let fallbackSettleTimer = null;
  let lightboxIndex = 0;

  const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const getNearestSlideIndex = () => {
    const trackRect = track.getBoundingClientRect();
    const trackCenter = trackRect.left + trackRect.width / 2;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < slides.length; i++) {
      const r = slides[i].getBoundingClientRect();
      const slideCenter = r.left + r.width / 2;
      const dist = Math.abs(slideCenter - trackCenter);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  // Construir marcadores accesibles desde data-marker-name de cada captura
  const markerButtons = [];
  if (markersNav) {
    markersNav.innerHTML = '';
    slides.forEach((slide, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'app-shots-marker';
      btn.setAttribute('aria-label', slide.dataset.markerName || `Ir a captura ${idx + 1}`);
      if (idx === 0) btn.setAttribute('aria-current', 'true');
      btn.addEventListener('click', () => scrollToSlide(idx));
      markersNav.appendChild(btn);
      markerButtons.push(btn);
    });
  }

  const syncMarkers = idx => {
    if (idx === activeIndex && markerButtons[idx]?.getAttribute('aria-current') === 'true') return;
    activeIndex = idx;
    markerButtons.forEach((btn, i) => {
      if (i === idx) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
    });
    if (counterEl) {
      counterEl.textContent = `${idx + 1} / ${total}`;
    }
  };

  const scrollToSlide = idx => {
    const wrappedIdx = ((idx % total) + total) % total;
    const targetSlide = slides[wrappedIdx];
    if (!targetSlide) return;
    pendingTargetIndex = wrappedIdx;
    syncMarkers(wrappedIdx);

    const trackRect = track.getBoundingClientRect();
    const slideRect = targetSlide.getBoundingClientRect();
    const delta = slideRect.left + slideRect.width / 2 - (trackRect.left + trackRect.width / 2);
    track.scrollBy({
      left: delta,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth'
    });
  };

  const handleScrollSettled = () => {
    const settledIdx = getNearestSlideIndex();
    if (pendingTargetIndex !== null) {
      pendingTargetIndex = null;
    }
    syncMarkers(settledIdx);
    if (settledIdx !== lastSettledIndex) {
      lastSettledIndex = settledIdx;
      if (statusEl) {
        const title = slides[settledIdx]?.dataset.shotTitle || `Captura ${settledIdx + 1}`;
        statusEl.textContent = `Captura ${settledIdx + 1} de ${total}: ${title}`;
      }
    }
  };

  prevBtn?.addEventListener('click', () => {
    const baseIdx = pendingTargetIndex !== null ? pendingTargetIndex : getNearestSlideIndex();
    scrollToSlide(baseIdx - 1);
  });

  nextBtn?.addEventListener('click', () => {
    const baseIdx = pendingTargetIndex !== null ? pendingTargetIndex : getNearestSlideIndex();
    scrollToSlide(baseIdx + 1);
  });

  track.addEventListener('scroll', () => {
    if (pendingTargetIndex === null) {
      if (!scrollRafId) {
        scrollRafId = requestAnimationFrame(() => {
          scrollRafId = 0;
          syncMarkers(getNearestSlideIndex());
        });
      }
    }
    if (!('onscrollend' in window)) {
      clearTimeout(fallbackSettleTimer);
      fallbackSettleTimer = setTimeout(handleScrollSettled, 140);
    }
  }, { passive: true });

  if ('onscrollend' in window) {
    track.addEventListener('scrollend', handleScrollSettled);
  }

  // Lightbox nativo para ver la captura ampliada en pantalla completa
  const renderLightboxSlide = idx => {
    if (!dialog || !lbImg) return;
    lightboxIndex = ((idx % total) + total) % total;
    const slide = slides[lightboxIndex];
    const img = slide?.querySelector('img');
    const title = slide?.dataset.shotTitle || '';
    const desc = slide?.dataset.shotDesc || '';
    if (img) {
      lbImg.src = img.getAttribute('src') || '';
      lbImg.alt = img.getAttribute('alt') || title;
    }
    if (lbTitle) lbTitle.textContent = `${lightboxIndex + 1} / ${total} · ${title}`;
    if (lbDesc) lbDesc.textContent = desc;
  };

  slides.forEach((slide, idx) => {
    const trigger = slide.querySelector('[data-shot-open]');
    trigger?.addEventListener('click', () => {
      if (!dialog) return;
      renderLightboxSlide(idx);
      if (!dialog.open) dialog.showModal();
    });
  });

  lbPrev?.addEventListener('click', () => renderLightboxSlide(lightboxIndex - 1));
  lbNext?.addEventListener('click', () => renderLightboxSlide(lightboxIndex + 1));
  lbClose?.addEventListener('click', () => {
    if (dialog?.open) dialog.close();
  });

  if (dialog) {
    dialog.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        renderLightboxSlide(lightboxIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        renderLightboxSlide(lightboxIndex + 1);
      }
    });

    // Fallback de light-dismiss en navegadores sin soporte de atributo closedby="any"
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) dialog.close();
      });
    }
  }
}
