import './styles.css';
import { ZeromixRenderer } from './renderer';
import { Cad3DOverlay, type CadViewMode } from './cad3d';
import {
  DEFAULT_STUDIO_PARAMS,
  applyStudioCssVars,
  loadStudioParams,
  renderStudioControls,
  saveStudioParams,
} from './studio';
import type { CatalogItem, Manifest, Mood, MountingId, StudioParams } from './types';

function formatDkk(amount: number): string {
  return `${amount.toLocaleString('da-DK')} kr`;
}

async function boot(): Promise<void> {
  const res = await fetch(`assets/manifest.json?v=${Date.now()}`);
  if (!res.ok) throw new Error(`Failed to load assets/manifest.json (${res.status})`);
  const manifest: Manifest = await res.json();

  const urlParams = new URLSearchParams(window.location.search);
  const isScreenshotMode = urlParams.get('screenshot') === '1';

  const params: StudioParams = loadStudioParams();
  applyStudioCssVars(params);

  const canvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
  const renderer = new ZeromixRenderer(canvas, manifest, params);
  const cadCanvas = document.getElementById('cad-canvas') as HTMLCanvasElement;
  const cadOverlay = new Cad3DOverlay(cadCanvas);
  renderer.setOnFrame((view) => cadOverlay.syncCameraView(view));

  const styles = manifest.styles ?? [];
  const validStyleIds = new Set<string>(styles.map((s) => s.id));
  const styleParam = urlParams.get('style');
  let activeStyleId: string =
    styleParam && validStyleIds.has(styleParam)
      ? styleParam
      : manifest.defaultStyle ?? styles[0]?.id ?? 'pietra';

  const mountings = manifest.mountings ?? [];
  const validMountIds = new Set<string>(mountings.map((m) => m.id));
  const mountParam = urlParams.get('mount');
  let activeMounting: MountingId =
    mountParam && validMountIds.has(mountParam) ? (mountParam as MountingId) : 'planlimet';

  // Unique sink models ordered cleanly: universal -> Planlimet/Nedfældet drainboards -> Underlimet-only
  const PREFERRED_SINK_ORDER = [
    'rektangulaer',
    'rund',
    'afsaetning-hojre',
    'afsaetning-venstre',
    'stor-rektangulaer',
    'kvadratisk',
  ];
  const rawSinkModelIds = [...new Set(manifest.items.filter((i) => i.zone === 'vask').map((i) => i.modelId))];
  const sinkModelIds = [
    ...PREFERRED_SINK_ORDER.filter((id) => rawSinkModelIds.includes(id)),
    ...rawSinkModelIds.filter((id) => !PREFERRED_SINK_ORDER.includes(id)),
  ];
  const findSinkItem = (modelId: string, mount: MountingId): CatalogItem | undefined =>
    manifest.items.find((i) => i.zone === 'vask' && i.modelId === modelId && i.mountingId === mount) ??
    manifest.items.find((i) => i.zone === 'vask' && i.modelId === modelId);

  // State
  let mood: Mood = urlParams.get('mood') === 'night' ? 'night' : 'day';
  let activeSinkModel: string | null = 'rektangulaer';
  let activeFaucetId: string | null = 'u-tud';
  const activeIds = new Set<string>();

  const syncActiveIdsFromState = () => {
    activeIds.clear();
    let activeSinkId: string | null = null;
    if (activeSinkModel) {
      const sinkItem = findSinkItem(activeSinkModel, activeMounting);
      if (sinkItem) {
        activeIds.add(sinkItem.id);
        activeSinkId = sinkItem.id;
      }
    }
    if (activeFaucetId) {
      const fItem = manifest.items.find((i) => i.id === activeFaucetId);
      if (fItem) activeIds.add(fItem.id);
    }
    cadOverlay.setActiveProducts(activeSinkId, activeFaucetId);
  };

  if (urlParams.get('bare') === '1') {
    activeSinkModel = null;
    activeFaucetId = null;
  } else {
    const sinkParam = urlParams.get('sink');
    if (sinkParam) {
      if (sinkModelIds.includes(sinkParam)) activeSinkModel = sinkParam;
      else {
        const direct = manifest.items.find((i) => i.id === sinkParam && i.zone === 'vask');
        if (direct) {
          activeSinkModel = direct.modelId;
          if (direct.mountingId) activeMounting = direct.mountingId;
        }
      }
    }
    const faucetParam = urlParams.get('faucet');
    if (faucetParam && manifest.items.some((i) => i.id === faucetParam && i.zone === 'vandhane')) {
      activeFaucetId = faucetParam;
    }
  }
  syncActiveIdsFromState();

  let detailId: string | null = null;
  let showStackInDetail = urlParams.get('stack') === '1';
  let opticsActive = false;
  let studioOpen = false;
  let bagOpen = false;
  const bagItems = new Map<string, number>();

  // DOM refs
  const loadingVeil = document.getElementById('loading-veil')!;
  const loadingProgress = document.getElementById('loading-progress')!;
  const hoverReadout = document.getElementById('hover-readout')!;
  const hoverTitle = document.getElementById('hover-title')!;
  const hoverMeta = document.getElementById('hover-meta')!;
  const zoneRail = document.getElementById('zone-rail')!;
  const leftScrim = document.getElementById('left-scrim')!;
  const bottomControls = document.getElementById('bottom-controls')!;
  const opticsLabels = document.getElementById('optics-labels')!;
  const btnMoodToggle = document.getElementById('btn-mood-toggle')!;
  const btnRandomize = document.getElementById('btn-randomize')!;
  const btnClear = document.getElementById('btn-clear')!;
  const btnCad = document.getElementById('btn-cad')!;
  const btnOptics = document.getElementById('btn-optics')!;
  const btnBag = document.getElementById('btn-bag')!;
  const bagCount = document.getElementById('bag-count')!;
  const wordmarkBtn = document.getElementById('wordmark-btn')!;

  const detailPanel = document.getElementById('detail-panel')!;
  const detailEyebrow = document.getElementById('detail-eyebrow')!;
  const detailTitle = document.getElementById('detail-title')!;
  const detailPrice = document.getElementById('detail-price')!;
  const detailMaterial = document.getElementById('detail-material')!;
  const detailDimensions = document.getElementById('detail-dimensions')!;
  const detailMounting = document.getElementById('detail-mounting')!;
  const detailAltThumb = document.getElementById('detail-alt-thumb') as HTMLImageElement;
  const detailPurchase = document.getElementById('detail-purchase')!;
  const detailShopLink = document.getElementById('detail-shop-link') as HTMLAnchorElement;
  const detailToggleStack = document.getElementById('detail-toggle-stack')!;
  const detailReturn = document.getElementById('detail-return')!;
  const detailPrev = document.getElementById('detail-prev')!;
  const detailNext = document.getElementById('detail-next')!;

  const bagDrawer = document.getElementById('bag-drawer')!;
  const bagItemsEl = document.getElementById('bag-items')!;
  const bagTotalPrice = document.getElementById('bag-total-price')!;
  const bagClose = document.getElementById('bag-close')!;
  const bagAddActive = document.getElementById('bag-add-active')!;

  const studioPanel = document.getElementById('studio-panel')!;
  const studioMoodTag = document.getElementById('studio-mood-tag')!;
  const studioControlsEl = document.getElementById('studio-controls')!;
  const studioClose = document.getElementById('studio-close')!;
  const studioShine = document.getElementById('studio-shine')!;
  const studioCopy = document.getElementById('studio-copy')!;
  const studioReset = document.getElementById('studio-reset')!;

  function getDefaultReadoutItem(): CatalogItem | null {
    if (activeSinkModel) return findSinkItem(activeSinkModel, activeMounting) ?? null;
    if (activeFaucetId) return manifest.items.find((i) => i.id === activeFaucetId) ?? null;
    return null;
  }

  function setHoverReadout(item: CatalogItem | null): void {
    const shown = item ?? getDefaultReadoutItem();
    if (!shown || detailId) {
      hoverReadout.classList.remove('is-visible');
      return;
    }
    hoverTitle.textContent = shown.title;
    hoverMeta.textContent = `${shown.subtitle} · ${shown.priceFormatted}`;
    hoverReadout.classList.add('is-visible');
  }

  function syncMoodUi(): void {
    const activeStyle = styles.find((s) => s.id === activeStyleId);
    document.body.dataset.mood = mood;
    document.body.dataset.tone = mood === 'night' || activeStyle?.tone === 'dark' ? 'dark' : 'light';
    const isNight = mood === 'night';
    btnMoodToggle.classList.toggle('is-night', isNight);
    btnMoodToggle.setAttribute('aria-pressed', String(isNight));
    btnMoodToggle.title = isNight ? 'Skift til nordisk dagslys (D)' : 'Skift til aftenstemning (N)';
    btnMoodToggle.setAttribute('aria-label', isNight ? 'Skift til nordisk dagslys' : 'Skift til aftenstemning');
    studioMoodTag.textContent = mood.toUpperCase();
    if (studioOpen) {
      renderStudioControls(studioControlsEl, params, mood, () => renderer.updateParams(params));
    }
  }

  function setMood(next: Mood, instant = false): void {
    mood = next;
    renderer.setMood(mood, instant);
    syncMoodUi();
  }

  async function setStyle(styleId: string, instant = false): Promise<void> {
    if (!validStyleIds.has(styleId)) return;
    activeStyleId = styleId;
    syncMoodUi();
    syncSelectorUi();
    await renderer.setStyle(styleId, instant);
  }

  function syncSelectorUi(): void {
    zoneRail.querySelectorAll<HTMLButtonElement>('[data-style-id]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.styleId === activeStyleId);
    });
    zoneRail.querySelectorAll<HTMLButtonElement>('[data-mount-id]').forEach((btn) => {
      const mId = btn.dataset.mountId as MountingId;
      // Every mounting is always selectable — switching to Planlimet/Nedfældet auto-selects a valid real SKU if needed!
      const hasAnyInMount = manifest.items.some((i) => i.zone === 'vask' && i.mountingId === mId);
      btn.disabled = !hasAnyInMount;
      btn.classList.toggle('is-active', hasAnyInMount && mId === activeMounting);
    });
    zoneRail.querySelectorAll<HTMLButtonElement>('[data-sink-model]').forEach((btn) => {
      const mId = btn.dataset.sinkModel!;
      const exactForMount = manifest.items.find((i) => i.zone === 'vask' && i.modelId === mId && i.mountingId === activeMounting);
      const fallbackItem = findSinkItem(mId, activeMounting);
      const displayItem = exactForMount ?? fallbackItem;
      // Keep undermount-only sinks cleanly clickable — clicking switches mounting to Underlimet smoothly!
      btn.disabled = false;
      btn.classList.toggle('is-alt-mount', !exactForMount);
      btn.classList.toggle('is-active', Boolean(exactForMount) && activeSinkModel === mId);
      if (displayItem) {
        const img = btn.querySelector<HTMLImageElement>('img');
        const nameEl = btn.querySelector<HTMLElement>('.item-thumb-btn__name');
        const priceEl = btn.querySelector<HTMLElement>('.item-thumb-btn__price');
        if (img) {
          img.src = `${displayItem.assets.thumb}?v=10`;
          img.alt = displayItem.shortName;
        }
        if (nameEl) nameEl.textContent = displayItem.shortName;
        if (priceEl) {
          if (exactForMount) {
            priceEl.textContent = displayItem.priceFormatted;
          } else {
            const availMounts = manifest.items
              .filter((i) => i.zone === 'vask' && i.modelId === mId && i.mountingId)
              .map((i) => i.mountingId!);
            const note = availMounts.includes('underlimet')
              ? 'kun underlimet'
              : 'plan-/nedfældet';
            priceEl.textContent = `${displayItem.priceFormatted} · ${note}`;
          }
        }
      }
    });
    zoneRail.querySelectorAll<HTMLButtonElement>('[data-faucet-id]').forEach((btn) => {
      btn.classList.toggle('is-active', activeFaucetId === btn.dataset.faucetId);
    });
  }

  function setMounting(mount: MountingId): void {
    if (activeMounting === mount && activeSinkModel) return;
    activeMounting = mount;
    // If current sink model isn't sold in this mounting on zeromix.dk, switch cleanly to Rektangulær (available in all 3 mountings!)
    const hasExact = activeSinkModel && manifest.items.some(
      (i) => i.zone === 'vask' && i.modelId === activeSinkModel && i.mountingId === mount
    );
    if (!hasExact) {
      const firstValid = manifest.items.find((i) => i.zone === 'vask' && i.mountingId === mount);
      activeSinkModel = firstValid?.modelId ?? 'rektangulaer';
    }
    syncActiveIdsFromState();
    renderer.setActiveItems(activeIds);
    syncSelectorUi();
    const curSink = activeSinkModel ? findSinkItem(activeSinkModel, activeMounting) : undefined;
    if (curSink) {
      setHoverReadout(curSink);
      if (detailId && manifest.items.find((i) => i.id === detailId)?.zone === 'vask') {
        openDetail(curSink.id);
      }
    }
  }

  function selectSinkModel(modelId: string): void {
    const item = findSinkItem(modelId, activeMounting);
    if (!item) return;
    if (activeSinkModel === modelId) {
      openDetail(item.id);
      return;
    }
    activeSinkModel = modelId;
    if (item.mountingId) activeMounting = item.mountingId;
    syncActiveIdsFromState();
    renderer.setActiveItems(activeIds);
    syncSelectorUi();
    setHoverReadout(item);
  }

  function selectFaucet(faucetId: string): void {
    const item = manifest.items.find((i) => i.id === faucetId);
    if (!item) return;
    if (activeFaucetId === faucetId) {
      openDetail(item.id);
      return;
    }
    activeFaucetId = faucetId;
    syncActiveIdsFromState();
    renderer.setActiveItems(activeIds);
    syncSelectorUi();
    setHoverReadout(item);
  }

  function buildZoneRail(): void {
    zoneRail.innerHTML = '';

    // 0. KØKKENSTIL switcher (shown when multiple native styles are installed)
    if (styles.length > 1) {
      const styleBox = document.createElement('div');
      styleBox.className = 'style-switcher';
      const sLabel = document.createElement('div');
      sLabel.className = 'zone-group__label';
      sLabel.textContent = 'KØKKENSTIL';
      const sList = document.createElement('div');
      sList.className = 'style-switcher__list';
      styles.forEach((st, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'style-btn';
        btn.dataset.styleId = st.id;
        btn.title = `${st.label} — ${st.subtitle} (${idx + 1})`;
        btn.innerHTML = `
          <span class="style-btn__swatch" style="background: linear-gradient(135deg, ${st.swatchStone} 52%, ${st.swatchWood} 52%);"></span>
          <span class="style-btn__text">
            <span class="style-btn__name">${st.label}</span>
          </span>
        `;
        btn.addEventListener('click', () => { void setStyle(st.id); });
        sList.appendChild(btn);
      });
      styleBox.append(sLabel, sList);
      zoneRail.appendChild(styleBox);
    }

    // 1. VANDHANE group at TOP — sits naturally over the bright warm-taupe wall so true matte-black studio faucets pop with zero glow or overexposure!
    const faucetGroup = document.createElement('div');
    faucetGroup.className = 'zone-group';
    const faucetLabel = document.createElement('div');
    faucetLabel.className = 'zone-group__label';
    faucetLabel.textContent = 'Vandhane';
    const faucetList = document.createElement('div');
    faucetList.className = 'zone-group__list';
    for (const item of manifest.items.filter((i) => i.zone === 'vandhane')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'item-thumb-btn';
      btn.dataset.faucetId = item.id;
      btn.innerHTML = `
        <img class="item-thumb-btn__img" src="${item.assets.thumb}?v=9" alt="${item.shortName}" />
        <span class="item-thumb-btn__meta">
          <span class="item-thumb-btn__name">${item.shortName}</span>
          <span class="item-thumb-btn__price">${item.priceFormatted}</span>
        </span>
      `;
      btn.addEventListener('mouseenter', () => {
        setHoverReadout(item);
        if (activeFaucetId === item.id) renderer.setHoveredId(item.id);
      });
      btn.addEventListener('mouseleave', () => {
        setHoverReadout(null);
        renderer.setHoveredId(null);
      });
      btn.addEventListener('click', () => selectFaucet(item.id));
      faucetList.appendChild(btn);
    }
    faucetGroup.append(faucetLabel, faucetList);
    zoneRail.appendChild(faucetGroup);

    // 2. MONTERING vertical floating 3D corner cutout selector (middle — aligns cleanly with countertop horizon!)
    const MOUNT_SUBTITLES: Record<MountingId, string> = {
      underlimet: '22 mm stenkant',
      planlimet: 'I plan med bordpladen',
      nedfaeldet: '2 mm kant ovenpå',
    };

    if (mountings.length > 0) {
      const mountGroup = document.createElement('div');
      mountGroup.className = 'zone-group';
      const label = document.createElement('div');
      label.className = 'zone-group__label';
      label.textContent = 'Montering';
      const list = document.createElement('div');
      list.className = 'zone-group__list';
      for (const m of mountings) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'item-thumb-btn item-thumb-btn--mount';
        btn.dataset.mountId = m.id;
        btn.title = `${m.shortDesc} (M)`;
        btn.innerHTML = `
          <img class="item-thumb-btn__img item-thumb-btn__img--mount" src="assets/thumb-mount-${m.id}.png?v=9" alt="${m.label}" />
          <span class="item-thumb-btn__meta">
            <span class="item-thumb-btn__name">${m.label}</span>
            <span class="item-thumb-btn__price">${MOUNT_SUBTITLES[m.id] ?? ''}</span>
          </span>
        `;
        btn.addEventListener('click', () => setMounting(m.id));
        list.appendChild(btn);
      }
      mountGroup.append(label, list);
      zoneRail.appendChild(mountGroup);
    }

    // 3. VASK group at BOTTOM — gleaming mirror-polished brass sink cutouts pop effortlessly over dark Pietra Grey stone & smoked oak!
    const sinkGroup = document.createElement('div');
    sinkGroup.className = 'zone-group';
    const sinkLabel = document.createElement('div');
    sinkLabel.className = 'zone-group__label';
    sinkLabel.textContent = 'Vask';
    const sinkList = document.createElement('div');
    sinkList.className = 'zone-group__list';
    for (const mId of sinkModelIds) {
      const sample = findSinkItem(mId, activeMounting);
      if (!sample) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'item-thumb-btn';
      btn.dataset.sinkModel = mId;
      btn.innerHTML = `
        <img class="item-thumb-btn__img" src="${sample.assets.thumb}?v=9" alt="${sample.shortName}" />
        <span class="item-thumb-btn__meta">
          <span class="item-thumb-btn__name">${sample.shortName}</span>
          <span class="item-thumb-btn__price">${sample.priceFormatted}</span>
        </span>
      `;
      btn.addEventListener('mouseenter', () => {
        const cur = findSinkItem(mId, activeMounting) ?? sample;
        setHoverReadout(cur);
        if (activeSinkModel === mId) renderer.setHoveredId(cur.id);
      });
      btn.addEventListener('mouseleave', () => {
        setHoverReadout(null);
        renderer.setHoveredId(null);
      });
      btn.addEventListener('click', () => selectSinkModel(mId));
      sinkList.appendChild(btn);
    }
    sinkGroup.append(sinkLabel, sinkList);
    zoneRail.appendChild(sinkGroup);

    syncSelectorUi();
  }

  function resolveDetailTarget(idOrModel: string): CatalogItem | undefined {
    return (
      manifest.items.find((i) => i.id === idOrModel) ??
      findSinkItem(idOrModel, activeMounting)
    );
  }

  function openDetail(itemIdOrModel: string, instant = false): void {
    const item = resolveDetailTarget(itemIdOrModel);
    if (!item) return;
    if (item.zone === 'vask') {
      activeSinkModel = item.modelId;
      if (item.mountingId) activeMounting = item.mountingId;
    } else if (item.zone === 'vandhane') {
      activeFaucetId = item.id;
    }
    syncActiveIdsFromState();
    renderer.setActiveItems(activeIds, instant);
    syncSelectorUi();

    detailId = item.id;
    renderer.setHoveredId(null);
    setHoverReadout(null);
    renderer.setDetail(detailId, showStackInDetail, instant);

    detailPanel.dataset.side = item.cardSide;
    detailEyebrow.textContent = item.subtitle;
    detailTitle.textContent = item.title;
    detailPrice.textContent = item.priceFormatted;
    detailMaterial.textContent = item.material;
    detailDimensions.textContent = item.dimensions;
    detailMounting.textContent = item.mounting;
    detailAltThumb.src = item.assets.thumb;
    detailAltThumb.alt = item.title;
    detailShopLink.href = item.url;
    detailToggleStack.textContent = showStackInDetail ? 'VIS 4K NÆRBILLEDE' : 'VIS I OPSTILLING';
    detailToggleStack.classList.toggle('is-active', showStackInDetail);

    detailPanel.hidden = false;
    zoneRail.classList.add('is-hidden');
    leftScrim.classList.add('is-hidden');
    bottomControls.classList.add('is-hidden');
  }

  function closeDetail(instant = false): void {
    detailId = null;
    showStackInDetail = false;
    renderer.setDetail(null, false, instant);
    detailPanel.hidden = true;
    zoneRail.classList.remove('is-hidden');
    leftScrim.classList.remove('is-hidden');
    bottomControls.classList.remove('is-hidden');
  }

  function cycleDetail(delta: number): void {
    if (!detailId) return;
    const cyclePool: CatalogItem[] = [
      ...sinkModelIds.map((m) => findSinkItem(m, activeMounting)).filter((x): x is CatalogItem => Boolean(x)),
      ...manifest.items.filter((i) => i.zone === 'vandhane'),
    ];
    const idx = cyclePool.findIndex((i) => i.id === detailId);
    if (idx < 0) return;
    const nextIdx = (idx + delta + cyclePool.length) % cyclePool.length;
    openDetail(cyclePool[nextIdx].id);
  }

  function syncBagUi(): void {
    let totalCount = 0;
    let totalDkk = 0;
    bagItemsEl.innerHTML = '';

    for (const [id, qty] of bagItems) {
      const item = manifest.items.find((i) => i.id === id);
      if (!item) continue;
      totalCount += qty;
      totalDkk += item.priceDkk * qty;
      const row = document.createElement('div');
      row.className = 'bag-item';
      row.innerHTML = `
        <img src="${item.assets.thumb}" alt="${item.shortName}" />
        <div>
          <div class="bag-item__title">${item.title}</div>
          <div class="bag-item__sub">${qty} × ${item.priceFormatted}</div>
        </div>
        <button class="icon-btn icon-btn--sm" type="button" aria-label="Fjern">✕</button>
      `;
      row.querySelector('button')!.addEventListener('click', () => {
        bagItems.delete(id);
        syncBagUi();
      });
      bagItemsEl.appendChild(row);
    }

    if (totalCount === 0) {
      bagItemsEl.innerHTML = `<p class="bag-empty">Din kurv er tom. Vælg montering, messingvask og vandhane, eller tilføj din aktive kombination nedenfor.</p>`;
    }
    bagTotalPrice.textContent = formatDkk(totalDkk);
    bagCount.textContent = String(totalCount);
    bagCount.hidden = totalCount === 0;
  }

  function setBagOpen(open: boolean): void {
    bagOpen = open;
    bagDrawer.hidden = !open;
    if (open) setStudioOpen(false);
    syncBagUi();
  }

  function setStudioOpen(open: boolean): void {
    studioOpen = open;
    studioPanel.hidden = !open;
    if (open) {
      setBagOpen(false);
      renderStudioControls(studioControlsEl, params, mood, () => renderer.updateParams(params));
    }
  }

  function setOptics(active: boolean, instant = false): void {
    opticsActive = active;
    renderer.setOptics(active, instant);
    opticsLabels.hidden = !active;
    btnOptics.classList.toggle('is-active', active);
  }

  function randomizeCombination(): void {
    const validSinks = manifest.items.filter((i) => i.zone === 'vask');
    const faucets = manifest.items.filter((i) => i.zone === 'vandhane');
    const prevKey = `${activeSinkModel}|${activeMounting}|${activeFaucetId}`;
    for (let attempt = 0; attempt < 8; attempt++) {
      const picked = validSinks[Math.floor(Math.random() * validSinks.length)];
      if (picked) {
        activeSinkModel = picked.modelId;
        if (picked.mountingId) activeMounting = picked.mountingId;
      }
      if (faucets.length > 0) {
        activeFaucetId = faucets[Math.floor(Math.random() * faucets.length)].id;
      }
      if (`${activeSinkModel}|${activeMounting}|${activeFaucetId}` !== prevKey) break;
    }
    syncActiveIdsFromState();
    renderer.setActiveItems(activeIds);
    syncSelectorUi();
  }

  // Event bindings
  wordmarkBtn.addEventListener('click', () => {
    if (detailId) closeDetail();
  });
  btnMoodToggle.addEventListener('click', () => setMood(mood === 'day' ? 'night' : 'day'));
  btnRandomize.addEventListener('click', () => {
    if (detailId) closeDetail();
    randomizeCombination();
  });
  btnClear.addEventListener('click', () => {
    if (detailId) closeDetail();
    activeSinkModel = null;
    activeFaucetId = null;
    syncActiveIdsFromState();
    renderer.setActiveItems(activeIds);
    syncSelectorUi();
    setHoverReadout(null);
  });
  const setCadMode = (next: CadViewMode) => {
    cadOverlay.setMode(next);
    btnCad.classList.toggle('is-active', next !== 'off');
    btnCad.innerHTML =
      next === 'overlay'
        ? '3D OVERLAY <span class="kbd">W</span>'
        : next === 'model'
          ? '3D MODEL <span class="kbd">W</span>'
          : '3D CAD <span class="kbd">W</span>';
  };
  const cycleCadMode = () => {
    const cur = cadOverlay.getMode();
    setCadMode(cur === 'off' ? 'overlay' : cur === 'overlay' ? 'model' : 'off');
  };
  btnCad.addEventListener('click', () => cycleCadMode());
  btnOptics.addEventListener('click', () => setOptics(!opticsActive));
  btnBag.addEventListener('click', () => setBagOpen(!bagOpen));
  bagClose.addEventListener('click', () => setBagOpen(false));
  bagAddActive.addEventListener('click', () => {
    for (const id of activeIds) bagItems.set(id, (bagItems.get(id) ?? 0) + 1);
    syncBagUi();
  });

  detailPurchase.addEventListener('click', () => {
    if (!detailId) return;
    bagItems.set(detailId, (bagItems.get(detailId) ?? 0) + 1);
    setBagOpen(true);
  });
  detailToggleStack.addEventListener('click', () => {
    if (!detailId) return;
    showStackInDetail = !showStackInDetail;
    renderer.setDetail(detailId, showStackInDetail);
    detailToggleStack.textContent = showStackInDetail ? 'VIS 4K NÆRBILLEDE' : 'VIS I OPSTILLING';
    detailToggleStack.classList.toggle('is-active', showStackInDetail);
  });
  detailReturn.addEventListener('click', () => closeDetail());
  detailPrev.addEventListener('click', () => cycleDetail(-1));
  detailNext.addEventListener('click', () => cycleDetail(1));

  studioClose.addEventListener('click', () => setStudioOpen(false));
  studioShine.addEventListener('click', () => renderer.triggerShinePreview());
  studioCopy.addEventListener('click', async () => {
    await navigator.clipboard.writeText(JSON.stringify(params, null, 2));
    studioCopy.textContent = 'COPIED';
    setTimeout(() => { studioCopy.textContent = 'COPY JSON'; }, 1200);
  });
  studioReset.addEventListener('click', () => {
    Object.assign(params, structuredClone(DEFAULT_STUDIO_PARAMS));
    saveStudioParams(params);
    applyStudioCssVars(params);
    renderer.updateParams(params);
    renderStudioControls(studioControlsEl, params, mood, () => renderer.updateParams(params));
  });

  // Canvas pointer interaction (CPU alpha-mask hit-testing)
  canvas.addEventListener('mousemove', (ev) => {
    const hit = renderer.hitTest(ev.clientX, ev.clientY);
    canvas.classList.toggle('is-pointer', Boolean(hit));
    renderer.setHoveredId(hit?.id ?? null);
    setHoverReadout(hit);
  });
  canvas.addEventListener('mouseleave', () => {
    canvas.classList.remove('is-pointer');
    renderer.setHoveredId(null);
    setHoverReadout(null);
  });
  canvas.addEventListener('click', (ev) => {
    if (detailId) return;
    const hit = renderer.hitTest(ev.clientX, ev.clientY);
    if (hit) openDetail(hit.id);
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (ev) => {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
    if (ev.code === 'Space') {
      ev.preventDefault();
      if (!ev.repeat) setOptics(true);
    } else if (ev.key === 'd' || ev.key === 'D') {
      setMood('day');
    } else if (ev.key === 'n' || ev.key === 'N') {
      setMood('night');
    } else if (ev.key === '1' && styles[0]) {
      void setStyle(styles[0].id);
    } else if (ev.key === '2' && styles[1]) {
      void setStyle(styles[1].id);
    } else if (ev.key === '3' && styles[2]) {
      void setStyle(styles[2].id);
    } else if ((ev.key === 'm' || ev.key === 'M') && mountings.length > 0) {
      const idx = mountings.findIndex((m) => m.id === activeMounting);
      const next = mountings[(idx + 1) % mountings.length].id;
      setMounting(next);
    } else if (ev.key === 'r' || ev.key === 'R') {
      if (detailId) closeDetail();
      randomizeCombination();
    } else if (ev.key === 'w' || ev.key === 'W') {
      cycleCadMode();
    } else if (ev.key === 'g' || ev.key === 'G') {
      setStudioOpen(!studioOpen);
    } else if (ev.key === 'Escape') {
      if (studioOpen) setStudioOpen(false);
      else if (bagOpen) setBagOpen(false);
      else if (detailId) closeDetail();
    } else if (ev.key === 'ArrowLeft' && detailId) {
      cycleDetail(-1);
    } else if (ev.key === 'ArrowRight' && detailId) {
      cycleDetail(1);
    }
  });
  window.addEventListener('keyup', (ev) => {
    if (ev.code === 'Space') {
      ev.preventDefault();
      setOptics(false);
    }
  });

  buildZoneRail();
  syncMoodUi();
  setHoverReadout(null);

  await Promise.all([
    renderer.loadDayAssets((p) => {
      loadingProgress.style.width = `${Math.round(p * 100)}%`;
    }, activeStyleId),
    document.fonts.ready,
  ]);

  renderer.setActiveItems(activeIds, true);
  renderer.setMood(mood, true);
  renderer.startLoop();

  if (mood === 'night' || isScreenshotMode) {
    await renderer.loadNightAssets();
  }
  const detailParam = urlParams.get('detail');
  if (detailParam) {
    const target = resolveDetailTarget(detailParam);
    if (target) {
      await renderer.ensureCloseupLoaded(target.id);
      openDetail(target.id, true);
    }
  }
  if (urlParams.get('optics') === '1') {
    await renderer.ensureMapsLoaded();
    setOptics(true, true);
  }
  const cadParam = urlParams.get('cad');
  if (cadParam === '1' || cadParam === 'overlay') {
    setCadMode('overlay');
  } else if (cadParam === 'model') {
    setCadMode('model');
  }
  if (urlParams.get('studio') === '1') {
    setStudioOpen(true);
  }
  if (urlParams.get('bag') === '1') {
    for (const id of activeIds) bagItems.set(id, 1);
    setBagOpen(true);
  }

  loadingVeil.classList.add('is-hidden');

  if (mood !== 'night' && !isScreenshotMode) {
    setTimeout(() => {
      void renderer.loadNightAssets().then(() => renderer.preloadOtherStyles());
    }, 300);
  } else if (!isScreenshotMode) {
    setTimeout(() => { void renderer.preloadOtherStyles(); }, 400);
  }
}

boot().catch((err) => {
  console.error(err);
  const veil = document.getElementById('loading-veil');
  if (veil) {
    veil.innerHTML = `<div class="loading-veil__inner"><span class="loading-veil__wordmark">ZEROMIX</span><span class="loading-veil__sub">${String(err.message || err)}</span></div>`;
  }
});
