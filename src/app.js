// TemanUsaha - Logika Aplikasi & Asisten UMKM Indonesia

// MODE MANDIRI: Jika true, sembunyikan Landing Page promosi & tutup pendaftaran umum (hanya login internal)
const STANDALONE_PRIVATE_MODE = true;

// Daftar akun dummy lama yang selalu dibersihkan (dideklarasikan global agar initApp tidak error saat refresh!)
const DUMMY_IDS = ['store-anw-beauty', 'store-haura-jewelry', 'store-berkah-barokah'];
const DUMMY_EMAILS = ['atikah.nurfadhilah@gmail.com', 'khulafaurrasyidin04@gmail.com', 'pemilik@toko.com'];

// ==================== JEMBATAN SINKRONISASI KATALOG PEMBELI (TOKOKU) ====================
const TOKOKU_FIREBASE_DB_URL = 'https://tokokilatumkm-default-rtdb.asia-southeast1.firebasedatabase.app';
const TOKOKU_FIRESTORE_BASE = 'https://firestore.googleapis.com/v1/projects/temanusaha-64423/databases/(default)/documents/public_catalog';
const TOKOKU_FIRESTORE_KEY = 'AIzaSyDlNS9iWizCxq6PLu3h8TJCUw0E_F3oOdw';
let TOKOKU_LINKED_SLUG = 'toko-humaira';

function makeTokokuSlug(name) {
  return String(name || 'toko')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'toko-humaira';
}

function isPlaceholderPosStoreName(name) {
  const clean = String(name || '').trim().toLowerCase();
  return !clean ||
    clean === 'pusat temanusaha' ||
    clean === 'toko temanusaha' ||
    clean === 'toko berkah mandiri' ||
    clean === 'toko berkah barokah';
}

function updateCatalogLinkUI(slug) {
  if (!slug || slug === '__main__') return;
  TOKOKU_LINKED_SLUG = slug;
  const fullUrl = `https://tokoku.andhyz.my.id/${slug}`;
  const linkEl = document.getElementById('catalog-open-link');
  if (linkEl) linkEl.href = fullUrl;
  const pillLinkEl = document.getElementById('catalog-url-pill');
  if (pillLinkEl) pillLinkEl.href = fullUrl;
  const pillTextEl = document.getElementById('catalog-url-pill-text');
  if (pillTextEl) pillTextEl.innerText = `tokoku.andhyz.my.id/${slug}`;
  const headEl = document.getElementById('catalog-sync-heading');
  if (headEl) headEl.innerText = 'Sinkronisasi Katalog Pembeli';
}

let pendingNewProductImage = '';
let pendingEditProductImage = '';
let latestTokokuOrdersCache = [];
let catalogSyncTimer = null;

function setCatalogSyncBadge(status, label) {
  const badge = document.getElementById('catalog-sync-badge');
  if (!badge) return;
  badge.innerText = label;
  if (status === 'ok') {
    badge.className = 'text-[10px] font-extrabold bg-emerald-400/20 text-emerald-200 border border-emerald-400/40 px-2.5 py-0.5 rounded-full';
  } else if (status === 'syncing') {
    badge.className = 'text-[10px] font-extrabold bg-amber-400/25 text-amber-200 border border-amber-300/40 px-2.5 py-0.5 rounded-full animate-pulse';
  } else {
    badge.className = 'text-[10px] font-extrabold bg-rose-500/30 text-rose-100 border border-rose-300/50 px-2.5 py-0.5 rounded-full';
  }
}

function isUntouchedDefaultDemoProducts(products) {
  if (!Array.isArray(products) || products.length === 0) return true;
  const demoNames = ['Beras Pandan Wangi 5kg', 'Minyak Goreng Sawit 2L', 'Telur Ayam Ras Segar 1kg'];
  const matchCount = products.filter(p => demoNames.includes(p.name)).length;
  return matchCount >= 2;
}

function normalizeTokokuWaPhone(raw) {
  let p = String(raw || '').replace(/\D/g, '');
  if (!p) return '6282299777924';
  if (p.startsWith('0')) p = '62' + p.substring(1);
  else if (!p.startsWith('62')) p = '62' + p;
  return p;
}

function generateTokokuSignature(phone, expYmd) {
  const cleanPhone = normalizeTokokuWaPhone(phone);
  const raw = `TOKOKILAT_SAAS_2026_HALAL_BERKAH|${cleanPhone}|${expYmd}`;
  let h1 = 0xdeadbeef ^ raw.length;
  let h2 = 0x41c6ce57 ^ raw.length;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const combined = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36).toUpperCase();
  return combined.padStart(6, '8').substring(0, 6);
}

function handleCatalogProductImageUpload(event, mode) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(evt) {
    const img = new Image();
    img.onload = function() {
      const canvas = document.createElement('canvas');
      const MAX_SIZE = 600;
      let w = img.width;
      let h = img.height;
      if (w > h) {
        if (w > MAX_SIZE) { h *= MAX_SIZE / w; w = MAX_SIZE; }
      } else {
        if (h > MAX_SIZE) { w *= MAX_SIZE / h; h = MAX_SIZE; }
      }
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const compressed = canvas.toDataURL('image/jpeg', 0.78);
      applyCatalogImagePreview(mode, compressed);
      const urlInp = document.getElementById(mode === 'new' ? 'new-prod-img-url' : 'edit-prod-img-url');
      if (urlInp) urlInp.value = '';
    };
    img.src = evt.target.result;
  };
  reader.readAsDataURL(file);
}

function handleCatalogProductImageUrl(url, mode) {
  const clean = (url || '').trim();
  applyCatalogImagePreview(mode, clean);
}

function clearCatalogProductImage(mode) {
  applyCatalogImagePreview(mode, '');
  const fileInp = document.getElementById(mode === 'new' ? 'new-prod-img-file' : 'edit-prod-img-file');
  const urlInp = document.getElementById(mode === 'new' ? 'new-prod-img-url' : 'edit-prod-img-url');
  if (fileInp) fileInp.value = '';
  if (urlInp) urlInp.value = '';
}

function applyCatalogImagePreview(mode, src) {
  if (mode === 'new') pendingNewProductImage = src || '';
  else pendingEditProductImage = src || '';

  const preview = document.getElementById(mode === 'new' ? 'new-prod-img-preview' : 'edit-prod-img-preview');
  const placeholder = document.getElementById(mode === 'new' ? 'new-prod-img-placeholder' : 'edit-prod-img-placeholder');
  if (preview && placeholder) {
    if (src) {
      preview.src = src;
      preview.classList.remove('hidden');
      placeholder.classList.add('hidden');
    } else {
      preview.src = '';
      preview.classList.add('hidden');
      placeholder.classList.remove('hidden');
    }
  }
}

async function fetchSingleSlugFromDualCloud(slug) {
  let rtdbData = null;
  let lastStatus = 200;
  try {
    const res = await fetch(`${TOKOKU_FIREBASE_DB_URL}/stores/${encodeURIComponent(slug)}.json?t=${Date.now()}`);
    lastStatus = res.status;
    if (res.ok) {
      const d = await res.json();
      if (d && d.name) rtdbData = d;
    }
  } catch (e) {}

  let fsData = null;
  let fsStatus = 0;
  try {
    const fsRes = await fetch(`${TOKOKU_FIRESTORE_BASE}/${encodeURIComponent(slug)}?key=${TOKOKU_FIRESTORE_KEY}&t=${Date.now()}`);
    fsStatus = fsRes.status;
    if (fsRes.ok) {
      const doc = await fsRes.json();
      const raw = doc && doc.fields && doc.fields.payloadJson && doc.fields.payloadJson.stringValue;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.name) fsData = parsed;
      }
    }
  } catch (e) {}

  if (rtdbData && fsData) {
    return { data: ((fsData.updatedAt || 0) > (rtdbData.updatedAt || 0)) ? fsData : rtdbData, status: 200 };
  }
  if (rtdbData || fsData) {
    return { data: rtdbData || fsData, status: 200 };
  }
  const bothDenied = (lastStatus === 401 || lastStatus === 403) && (fsStatus === 401 || fsStatus === 403 || fsStatus === 0);
  return { data: null, status: bothDenied ? 401 : 200 };
}

async function fetchRemoteTokokuStore() {
  // Cek __main__ (toko utama aktif di Mode Mandiri, misal Ahaku Store atau Toko Humaira) terlebih dahulu
  const mainRes = await fetchSingleSlugFromDualCloud('__main__');
  if (mainRes.status === 401) {
    const err = new Error('HTTP_401');
    err.status = 401;
    throw err;
  }

  // Jika __main__ sempat tertimpa nama placeholder 'Toko TemanUsaha', pulihkan nama toko asli dari slug aktif (misal ahaku-store)
  if (mainRes.data && mainRes.data.name) {
    if (isPlaceholderPosStoreName(mainRes.data.name)) {
      const ahakuRes = await fetchSingleSlugFromDualCloud('ahaku-store');
      if (ahakuRes.data && ahakuRes.data.name && !isPlaceholderPosStoreName(ahakuRes.data.name)) {
        mainRes.data.name = ahakuRes.data.name;
        if (ahakuRes.data.customCategories && !mainRes.data.customCategories) {
          mainRes.data.customCategories = ahakuRes.data.customCategories;
        }
      }
    }
    updateCatalogLinkUI(makeTokokuSlug(mainRes.data.name));
    return mainRes.data;
  }

  const profileSlug = (state.storeProfile && !isPlaceholderPosStoreName(state.storeProfile.name))
    ? makeTokokuSlug(state.storeProfile.name)
    : 'ahaku-store';
  const slugRes = await fetchSingleSlugFromDualCloud(profileSlug);
  if (slugRes.data && slugRes.data.name) {
    updateCatalogLinkUI(makeTokokuSlug(slugRes.data.name));
    return slugRes.data;
  }
  return null;
}

async function writeRemoteTokokuStore(storePayload) {
  storePayload.updatedAt = storePayload.updatedAt || Date.now();
  const activeSlug = makeTokokuSlug(storePayload.name);
  updateCatalogLinkUI(activeSlug);
  const slugsToWrite = Array.from(new Set([activeSlug, '__main__', 'toko-humaira']));

  let anyOk = false;
  let lastStatus = 0;

  for (const sl of slugsToWrite) {
    try {
      const r1 = await fetch(`${TOKOKU_FIREBASE_DB_URL}/stores/${encodeURIComponent(sl)}.json`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(storePayload)
      });
      lastStatus = r1.status;
      if (r1.ok) anyOk = true;
    } catch (e) {}

    try {
      const r2 = await fetch(`${TOKOKU_FIRESTORE_BASE}/${encodeURIComponent(sl)}?key=${TOKOKU_FIRESTORE_KEY}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            payloadJson: { stringValue: JSON.stringify(storePayload) },
            updatedAt: { integerValue: String(storePayload.updatedAt) }
          }
        })
      });
      if (r2.ok) anyOk = true;
      else if (!lastStatus) lastStatus = r2.status;
    } catch (e) {}
  }

  return { ok: anyOk, status: anyOk ? 200 : (lastStatus || 401), slug: activeSlug };
}

function renderIncomingTokokuOrders(orders) {
  latestTokokuOrdersCache = Array.isArray(orders) ? orders : [];
  const box = document.getElementById('tokoku-incoming-orders-box');
  const list = document.getElementById('tokoku-incoming-orders-list');
  const title = document.getElementById('tokoku-incoming-orders-title');
  if (!box || !list) return;

  const pendingOrders = latestTokokuOrdersCache.filter(o => o && !o.posRecorded);
  if (pendingOrders.length === 0) {
    box.classList.add('hidden');
    list.innerHTML = '';
    return;
  }

  box.classList.remove('hidden');
  if (title) title.innerText = `${pendingOrders.length} Pesanan Baru dari Katalog Online (Belum Dicatat ke Kasir):`;

  list.innerHTML = pendingOrders.slice(0, 5).map(ord => {
    const summary = (ord.items || []).map(it => `${it.name}${it.variant ? ` (${it.variant})` : ''} x${it.qty}`).join(', ');
    const safeId = String(ord.id || '').replace(/'/g, '');
    const slotTag = ord.deliveryMethod ? `<span class="text-[10px] bg-white/15 text-amber-200 px-2 py-0.5 rounded-full font-bold">${ord.deliveryMethod}</span>` : '';
    const payTag = ord.paymentMethod ? `<span class="text-[10px] bg-emerald-400/20 text-emerald-100 px-2 py-0.5 rounded-full font-semibold">${ord.paymentMethod}</span>` : '';
    const distTag = (ord.distanceKm !== undefined && ord.distanceKm !== null && ord.distanceKm !== '')
      ? `<span class="text-[10px] bg-sky-400/25 text-sky-100 px-2 py-0.5 rounded-full font-bold">📏 ${ord.distanceKm} km</span>`
      : '';
    const mapsLink = ord.mapsUrl ||
      ((ord.buyerLat !== undefined && ord.buyerLat !== '' && !isNaN(parseFloat(ord.buyerLat)))
        ? `https://www.google.com/maps?q=${ord.buyerLat},${ord.buyerLng}`
        : '');
    const addrText = ord.fullAddress || ord.customerAddress || '';

    return `
      <div class="bg-white/10 backdrop-blur-sm border border-white/15 rounded-xl px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div class="min-w-0 space-y-0.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-bold text-white truncate">${ord.customerName || 'Pelanggan WA'}</span>
            ${slotTag}
            ${payTag}
            ${distTag}
            <span class="text-[10px] font-normal text-emerald-200">• ${ord.date || ''}</span>
          </div>
          <div class="text-[11px] text-emerald-100/90 truncate">${summary} — <strong class="text-amber-300">${formatRupiah(ord.total || 0)}</strong></div>
          ${addrText ? `<div class="text-[11px] text-emerald-200/85 truncate">📍 ${addrText}</div>` : ''}
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          ${mapsLink ? `
            <a href="${mapsLink}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1.5 rounded-lg bg-sky-500/30 hover:bg-sky-500/45 border border-sky-300/40 text-white font-bold text-[11px] whitespace-nowrap">
              🗺️ Maps
            </a>
          ` : ''}
          <button onclick="importTokokuOrderToCashier('${safeId}')" class="px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-[11px] whitespace-nowrap">
            ✓ Terima & Catat Kasir
          </button>
          <button onclick="dismissTokokuOrder('${safeId}')" title="Abaikan pesanan ini" class="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px]">
            ✕
          </button>
        </div>
      </div>
    `;
  }).join('');
}

async function importTokokuOrderToCashier(orderId) {
  try {
    const remoteStore = await fetchRemoteTokokuStore();
    if (!remoteStore || !Array.isArray(remoteStore.orders)) return;
    const ordIdx = remoteStore.orders.findIndex(o => String(o.id) === String(orderId));
    if (ordIdx === -1) return;
    const ord = remoteStore.orders[ordIdx];
    if (ord.posRecorded) return;

    let totalCost = 0;
    const trxItems = [];

    (ord.items || []).forEach(it => {
      const prod = state.products.find(p =>
        String(p.id) === String(it.posId || it.id) ||
        (p.name || '').trim().toLowerCase() === String(it.name || '').trim().toLowerCase()
      );
      const qty = Number(it.qty) || 1;
      const sellPrice = Number(it.price) || (prod ? prod.sellPrice : 0);
      const costPrice = prod ? (Number(prod.costPrice) || 0) : Math.round(sellPrice * 0.75);
      totalCost += costPrice * qty;

      if (prod && !ord.stockDeducted) {
        prod.stock = Math.max(0, (Number(prod.stock) || 0) - qty);
      }

      trxItems.push({
        productId: prod ? prod.id : it.id,
        name: it.variant ? `${it.name} (${it.variant})` : it.name,
        qty,
        price: sellPrice,
        cost: costPrice
      });
    });

    const totalAmount = Number(ord.total) || trxItems.reduce((s, x) => s + x.price * x.qty, 0);
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    state.transactions.push({
      id: 'trx-wa-' + Date.now(),
      time: timeStr,
      type: 'sale',
      customer: `${ord.customerName || 'Pembeli Online'} (Katalog WA)`,
      items: trxItems,
      totalAmount,
      totalCost,
      grossProfit: totalAmount - totalCost,
      paymentMethod: 'cash',
      status: 'paid'
    });

    remoteStore.orders[ordIdx].posRecorded = true;
    remoteStore.orders[ordIdx].stockDeducted = true;
    remoteStore.updatedAt = Date.now();

    await writeRemoteTokokuStore(remoteStore);

    renderIncomingTokokuOrders(remoteStore.orders);
    saveState({ syncCatalog: true });
    renderAll();
    alert(`✅ Pesanan "${ord.customerName}" sebesar ${formatRupiah(totalAmount)} berhasil dicatat ke omzet Kasir & stok otomatis disesuaikan!`);
  } catch (err) {
    alert('Gagal mencatat pesanan dari katalog: ' + err.message);
  }
}

async function dismissTokokuOrder(orderId) {
  try {
    const remoteStore = await fetchRemoteTokokuStore();
    if (!remoteStore || !Array.isArray(remoteStore.orders)) return;
    const ordIdx = remoteStore.orders.findIndex(o => String(o.id) === String(orderId));
    if (ordIdx === -1) return;
    remoteStore.orders[ordIdx].posRecorded = true;
    remoteStore.updatedAt = Date.now();
    await writeRemoteTokokuStore(remoteStore);
    renderIncomingTokokuOrders(remoteStore.orders);
  } catch (e) {}
}

/**
 * Mengirim produk, harga jual, stok & profil dari Kasir TemanUsaha -> Katalog Pembeli (tokoku.andhyz.my.id/toko-humaira)
 * Mempertahankan foto, diskon, varian, grosir, dan riwayat pesanan WA yang sudah ada di Katalog.
 */
async function syncProductsToTokokuCatalog(showFeedback = false) {
  try {
    setCatalogSyncBadge('syncing', '⏳ Menyinkronkan...');
    let remoteStore = null;
    try {
      remoteStore = await fetchRemoteTokokuStore();
    } catch (fetchErr) {
      if (fetchErr.status === 401 || fetchErr.status === 403) {
        setCatalogSyncBadge('error', '⚠️ Firebase Katalog Terkunci (Cek Rules)');
        if (showFeedback) {
          alert('⚠️ Database Firebase "tokokilatumkm" masih terkunci (Rules Expired 30 Hari)!\n\nBuka Firebase Console > project tokokilatumkm > Realtime Database > tab Rules, ubah .read dan .write menjadi true lalu klik Publish.');
        }
        return false;
      }
    }

    const existingProducts = (remoteStore && Array.isArray(remoteStore.products)) ? remoteStore.products : [];
    const hasRealRemoteProducts = existingProducts.length > 0 &&
      !(existingProducts.length === 1 && existingProducts[0].name === 'Produk Unggulan Toko Humaira');

    // PENGAMAN ANTI-TIMPA: Jangan timpa katalog asli dengan produk sembako demo bawaan!
    if (!showFeedback && isUntouchedDefaultDemoProducts(state.products) && hasRealRemoteProducts) {
      await pullFromTokokuCatalog(false);
      return true;
    }

    const existingById = new Map();
    const existingByName = new Map();
    existingProducts.forEach(ep => {
      if (!ep) return;
      if (ep.id) existingById.set(String(ep.id), ep);
      if (ep.posId) existingById.set(String(ep.posId), ep);
      if (ep.name) existingByName.set(String(ep.name).trim().toLowerCase(), ep);
    });

    const mergedProducts = (state.products || []).map((p, idx) => {
      const match = existingById.get(String(p.id)) || existingByName.get(String(p.name || '').trim().toLowerCase());
      const resolvedImage = (p.image !== undefined && p.image !== '')
        ? p.image
        : (p.imageCleared ? '' : ((match && match.image) || ''));
      const resolvedDesc = (p.desc && p.desc.trim())
        ? p.desc.trim()
        : ((match && match.desc) || `Tersedia dalam satuan ${p.unit || 'pcs'}. Siap dipesan langsung via WhatsApp.`);

      // Pastikan p.image di lokal ikut menyimpan foto katalog yang sudah ada agar terlihat juga di tabel Kasir
      if (!p.image && resolvedImage && !p.imageCleared) {
        p.image = resolvedImage;
      }

      return {
        ...(match || {}),
        id: match ? match.id : (p.id || ('prod_' + (idx + 1))),
        posId: p.id,
        name: p.name,
        price: Number(p.sellPrice) || 0,
        stock: Math.max(0, Number(p.stock) || 0),
        category: (p.category !== undefined) ? p.category : ((match && match.category) || ''),
        isBestSeller: p.isBestSeller !== undefined ? !!p.isBestSeller : !!(match && match.isBestSeller),
        isBundle: p.isBundle !== undefined ? !!p.isBundle : !!(match && match.isBundle),
        isHidden: p.isHidden !== undefined ? !!p.isHidden : !!(match && match.isHidden),
        wholesaleMin: p.wholesaleMin || (match && match.wholesaleMin) || 0,
        wholesalePrice: p.wholesalePrice || (match && match.wholesalePrice) || 0,
        weight: p.weight || (match && match.weight) || 0,
        variants: p.variants || (match && match.variants) || '',
        image: resolvedImage,
        desc: resolvedDesc
      };
    });

    const profile = state.storeProfile || {};
    const storePhone = normalizeTokokuWaPhone((remoteStore && remoteStore.phone) || profile.phone || '6282299777924');
    const expYmd = (remoteStore && remoteStore.exp) || '20991231';
    const isImageLogo = profile.logo && (profile.logo.startsWith('data:image') || profile.logo.startsWith('http'));

    const resolvedStoreName = !isPlaceholderPosStoreName(profile.name)
      ? profile.name
      : ((remoteStore && !isPlaceholderPosStoreName(remoteStore.name)) ? remoteStore.name : 'Ahaku Store');

    if (isPlaceholderPosStoreName(profile.name) && state.storeProfile) {
      state.storeProfile.name = resolvedStoreName;
    }

    const updatedStorePayload = {
      ...(remoteStore || {}),
      name: resolvedStoreName,
      phone: storePhone,
      location: (profile.address && profile.address !== 'Alamat Toko Belum Diatur' && profile.address !== 'Pasar Induk Blok A No. 12')
        ? profile.address
        : ((remoteStore && remoteStore.location) || 'Makassar'),
      logo: isImageLogo ? profile.logo : ((remoteStore && remoteStore.logo) || ''),
      pin: (remoteStore && remoteStore.pin) || '@Adiba05',
      exp: expYmd,
      sig: generateTokokuSignature(storePhone, expYmd),
      payments: (remoteStore && remoteStore.payments) || ['COD', 'QRIS', 'Transfer Bank'],
      freeOngkirMin: (remoteStore && remoteStore.freeOngkirMin !== undefined) ? remoteStore.freeOngkirMin : 75000,
      localDeliveryFee: (remoteStore && remoteStore.localDeliveryFee !== undefined) ? remoteStore.localDeliveryFee : 5000,
      morningSlot: (remoteStore && remoteStore.morningSlot) || '08.00 - 11.00',
      afternoonSlot: (remoteStore && remoteStore.afternoonSlot) || '16.00 - 18.00',
      announcement: (remoteStore && remoteStore.announcement) || '🛵 Pesan Sembako dari Rumah! Antar Kloter Pagi (08.00) & Sore (16.00) • GRATIS ANTAR Min. Belanja Rp 75.000 • Bisa Bayar COD!',
      nicheKey: (remoteStore && remoteStore.nicheKey) || 'sembako',
      nicheInfo: (remoteStore && remoteStore.nicheInfo) || {
        theme: { bannerGrad: 'from-emerald-800 to-teal-900', avatar: '🛒' }
      },
      products: mergedProducts,
      updatedAt: Date.now()
    };

    const writeResult = await writeRemoteTokokuStore(updatedStorePayload);

    if (!writeResult.ok) {
      if (writeResult.status === 401 || writeResult.status === 403) {
        setCatalogSyncBadge('error', '⚠️ Firebase Katalog Terkunci (Cek Rules)');
        if (showFeedback) {
          alert('⚠️ Gagal mengirim ke katalog karena Rules Firebase terkunci (401).\n\nSilakan buka Firebase Console > Realtime Database / Firestore > Rules, ubah read & write menjadi true lalu Publish.');
        }
      } else {
        setCatalogSyncBadge('error', '⚠️ Gagal Sinkron (HTTP ' + writeResult.status + ')');
      }
      return false;
    }

    if (remoteStore && Array.isArray(remoteStore.orders)) {
      renderIncomingTokokuOrders(remoteStore.orders);
    }

    setCatalogSyncBadge('ok', `🟢 Tersambung (${mergedProducts.length} Produk Aktif)`);
    if (showFeedback) {
      renderAll();
      alert(`✅ Berhasil! ${mergedProducts.length} produk, harga jual, foto, dan sisa stok dari Kasir sudah tampil live di:\nhttps://tokoku.andhyz.my.id/${writeResult.slug}`);
    }
    return true;
  } catch (err) {
    console.warn('Catalog sync error:', err);
    setCatalogSyncBadge('error', '⚠️ Koneksi Katalog Offline');
    if (showFeedback) {
      alert('Gagal terhubung ke server katalog: ' + err.message);
    }
    return false;
  }
}

/**
 * Menarik produk & pesanan dari Katalog Pembeli (tokoku.andhyz.my.id/toko-humaira) masuk ke Kasir TemanUsaha.
 * Mempertahankan Harga Beli/Modal (costPrice) yang sudah pernah dicatat di Kasir.
 */
async function pullFromTokokuCatalog(showFeedback = false) {
  try {
    setCatalogSyncBadge('syncing', '⏳ Menarik Katalog...');
    const remoteStore = await fetchRemoteTokokuStore();

    if (!remoteStore || !Array.isArray(remoteStore.products) || remoteStore.products.length === 0) {
      setCatalogSyncBadge('ok', '🟢 Katalog Siap (Belum Ada Produk)');
      if (showFeedback) {
        alert('Katalog online belum memiliki produk. Silakan klik "Kirim ke Katalog Pembeli" untuk mengirim daftar barang dari Kasir.');
      }
      return false;
    }

    renderIncomingTokokuOrders(remoteStore.orders || []);

    // Jika katalog remote hanya berisi 1 produk dummy placeholder dan kita sudah punya produk sendiri, jangan timpa
    if (!showFeedback && remoteStore.products.length === 1 && remoteStore.products[0].name === 'Produk Unggulan Toko Humaira' && !isUntouchedDefaultDemoProducts(state.products)) {
      setCatalogSyncBadge('ok', `🟢 Tersambung (${state.products.length} Produk)`);
      return false;
    }

    const localById = new Map();
    const localByName = new Map();
    (state.products || []).forEach(lp => {
      if (lp.id) localById.set(String(lp.id), lp);
      if (lp.name) localByName.set(String(lp.name).trim().toLowerCase(), lp);
    });

    const importedProducts = remoteStore.products.map((rp, idx) => {
      const existingLocal = (rp.posId && localById.get(String(rp.posId))) ||
        localById.get(String(rp.id)) ||
        localByName.get(String(rp.name || '').trim().toLowerCase());

      const sellPrice = Number(rp.price) || (existingLocal ? existingLocal.sellPrice : 0);
      // Jika produk baru dari katalog belum punya harga modal di kasir, estimasi awal 75% dari harga jual (bisa diedit kapan saja)
      const costPrice = existingLocal ? Number(existingLocal.costPrice) : Math.round(sellPrice * 0.75);
      const hasStock = rp.stock !== undefined && rp.stock !== null && String(rp.stock).trim() !== '';
      const stock = hasStock ? Math.max(0, parseInt(rp.stock, 10) || 0) : (existingLocal ? existingLocal.stock : 20);

      return {
        id: existingLocal ? existingLocal.id : (rp.posId || rp.id || ('prod-tk-' + Date.now() + '-' + idx)),
        name: rp.name || 'Produk Katalog',
        category: (rp.category !== undefined) ? rp.category : (existingLocal ? existingLocal.category : 'Sembako'),
        costPrice,
        sellPrice,
        stock,
        minStock: existingLocal ? (existingLocal.minStock || 5) : 5,
        dailySalesAvg: existingLocal ? (existingLocal.dailySalesAvg || 1) : 1,
        unit: existingLocal ? (existingLocal.unit || 'pcs') : 'pcs',
        isHidden: rp.isHidden !== undefined ? !!rp.isHidden : !!(existingLocal && existingLocal.isHidden),
        image: rp.image || (existingLocal ? existingLocal.image : ''),
        desc: rp.desc || (existingLocal ? existingLocal.desc : '')
      };
    });

    state.products = importedProducts;
    if (Array.isArray(remoteStore.customCategories) && remoteStore.customCategories.length > 0) {
      state.customCategories = [...remoteStore.customCategories];
    }
    if (remoteStore.name && !isPlaceholderPosStoreName(remoteStore.name) && (!state.storeProfile || isPlaceholderPosStoreName(state.storeProfile.name))) {
      state.storeProfile = {
        ...state.storeProfile,
        name: remoteStore.name,
        address: remoteStore.location || (state.storeProfile && state.storeProfile.address) || 'Makassar',
        logo: (remoteStore.logo && remoteStore.logo.trim()) ? remoteStore.logo : ((state.storeProfile && state.storeProfile.logo) || '🛍️')
      };
    }

    saveState({ syncCatalog: false });
    renderAll();
    setCatalogSyncBadge('ok', `🟢 Tersambung (${importedProducts.length} Produk Aktif)`);

    if (showFeedback) {
      alert(`✅ Berhasil menarik ${importedProducts.length} produk dari Katalog Pembeli (${remoteStore.name}) ke Kasir!\n\nCatatan: Untuk produk baru dari katalog, silakan cek/sesuaikan Harga Beli (Modal) melalui tombol "✏️ Edit" agar hitungan Laba Bersih makin akurat.`);
    }
    return true;
  } catch (err) {
    console.warn('Pull catalog error:', err);
    if (err.status === 401 || err.status === 403) {
      setCatalogSyncBadge('error', '⚠️ Firebase Katalog Terkunci (Cek Rules)');
      if (showFeedback) {
        alert('⚠️ Database Firebase "tokokilatumkm" terkunci (Rules Expired 30 Hari).\n\nBuka Firebase Console > project tokokilatumkm > Realtime Database > Rules, ubah .read dan .write menjadi true lalu Publish.');
      }
    } else {
      setCatalogSyncBadge('error', '⚠️ Gagal Tarik Katalog');
      if (showFeedback) alert('Gagal menarik data katalog: ' + err.message);
    }
    return false;
  }
}

function scheduleAutoCatalogSync() {
  if (catalogSyncTimer) clearTimeout(catalogSyncTimer);
  catalogSyncTimer = setTimeout(() => {
    syncProductsToTokokuCatalog(false);
  }, 600);
}

async function initTokokuCatalogBridge() {
  try {
    const remoteStore = await fetchRemoteTokokuStore();
    if (remoteStore) {
      renderIncomingTokokuOrders(remoteStore.orders || []);
      const remoteProds = Array.isArray(remoteStore.products) ? remoteStore.products : [];
      const hasRealRemote = remoteProds.length > 0 &&
        !(remoteProds.length === 1 && remoteProds[0].name === 'Produk Unggulan Toko Humaira');

      if (isUntouchedDefaultDemoProducts(state.products) && hasRealRemote) {
        await pullFromTokokuCatalog(false);
        return;
      }
      setCatalogSyncBadge('ok', `🟢 Tersambung (${remoteProds.length} Produk di Katalog)`);
    } else {
      setCatalogSyncBadge('ok', '🟢 Siap Kirim ke Katalog');
    }
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      setCatalogSyncBadge('error', '⚠️ Firebase Katalog Terkunci (Cek Rules)');
    } else {
      setCatalogSyncBadge('error', '⚠️ Katalog Belum Terhubung');
    }
  }
}

const SEMBAKO_ONLINE_POS_STARTER = [
  {
    id: 'sembako_pkt_1',
    name: 'Paket Sembako Hemat Keluarga (Beras 5kg + Minyak 1L + Gula 1kg)',
    category: 'Paket Hemat',
    costPrice: 97500,
    sellPrice: 105000,
    stock: 15,
    minStock: 5,
    dailySalesAvg: 3,
    unit: 'paket',
    weight: 7000,
    isBestSeller: true,
    isBundle: true,
    image: '',
    desc: 'Paket komplit kebutuhan pokok dapur: Beras Pulen 5 Kg + Minyak Goreng Pouch 1 Liter + Gula Pasir 1 Kg. Otomatis GRATIS ANTAR ke rumah!'
  },
  {
    id: 'sembako_pkt_2',
    name: 'Paket Dapur Siap Masak (Minyak 2L + Telur 1kg + Terigu 1kg + Kecap)',
    category: 'Paket Hemat',
    costPrice: 76500,
    sellPrice: 84000,
    stock: 15,
    minStock: 5,
    dailySalesAvg: 3,
    unit: 'paket',
    weight: 4500,
    isBestSeller: true,
    isBundle: true,
    image: '',
    desc: 'Isi paket: Minyak Goreng 2 Liter + Telur Ayam Segar 1 Kg (~16 btr) + Tepung Terigu 1 Kg + Kecap Manis Pouch. Otomatis GRATIS ANTAR!'
  },
  {
    id: 'sembako_pkt_3',
    name: 'Paket Stok Harian (Mie Goreng 10 bks + Telur 1/2 kg + Kopi 1 Renceng)',
    category: 'Paket Hemat',
    costPrice: 53000,
    sellPrice: 59000,
    stock: 20,
    minStock: 5,
    dailySalesAvg: 2,
    unit: 'paket',
    weight: 1800,
    isBundle: true,
    image: '',
    desc: 'Praktis untuk stok di rumah: 10 bungkus Mie Instan Goreng + Telur Ayam 1/2 Kg + Kopi Sachet 1 Renceng (10 sch).'
  },
  {
    id: 'sembako_1',
    name: 'Beras Pulen Pilihan 5 Kg (Karung Kemasan)',
    category: 'Beras & Minyak',
    costPrice: 67500,
    sellPrice: 73000,
    wholesaleMin: 2,
    wholesalePrice: 71500,
    stock: 25,
    minStock: 8,
    dailySalesAvg: 4,
    unit: 'karung',
    weight: 5000,
    isBestSeller: true,
    image: '',
    desc: 'Beras putih bersih, pulen, tidak berbau dan bebas kutu. Beli minimal 2 karung otomatis dapat harga grosir!'
  },
  {
    id: 'sembako_2',
    name: 'Minyak Goreng Sawit Pouch 2 Liter',
    category: 'Beras & Minyak',
    costPrice: 32000,
    sellPrice: 35500,
    wholesaleMin: 3,
    wholesalePrice: 34500,
    stock: 30,
    minStock: 10,
    dailySalesAvg: 4,
    unit: 'pouch',
    weight: 2000,
    isBestSeller: true,
    image: '',
    desc: 'Minyak goreng jernih kemasan pouch 2 liter bermerek resmi, hemat untuk masak harian keluarga.'
  },
  {
    id: 'sembako_3',
    name: 'Minyak Goreng Sawit Pouch 1 Liter',
    category: 'Beras & Minyak',
    costPrice: 16500,
    sellPrice: 18500,
    stock: 30,
    minStock: 10,
    dailySalesAvg: 3,
    unit: 'pouch',
    weight: 1000,
    image: '',
    desc: 'Kemasan praktis pouch 1 liter minyak goreng jernih berkualitas.'
  },
  {
    id: 'sembako_4',
    name: 'Telur Ayam Ras Segar 1 Rak (Isi 30 Butir)',
    category: 'Telur & Gula',
    costPrice: 49000,
    sellPrice: 54000,
    stock: 20,
    minStock: 6,
    dailySalesAvg: 3,
    unit: 'rak',
    weight: 1900,
    isBestSeller: true,
    image: '',
    desc: 'Telur ayam segar pilihan langsung dari peternak, cangkang bersih dan utuh diantar hati-hati sampai rumah.'
  },
  {
    id: 'sembako_5',
    name: 'Telur Ayam Ras Segar 1 Kg (~16 Butir)',
    category: 'Telur & Gula',
    costPrice: 26500,
    sellPrice: 29500,
    stock: 25,
    minStock: 8,
    dailySalesAvg: 5,
    unit: 'kg',
    weight: 1000,
    image: '',
    desc: 'Telur ayam segar timbangan pas 1 kilogram, dikemas aman anti pecah.'
  },
  {
    id: 'sembako_6',
    name: 'Gula Pasir Kristal Putih 1 Kg',
    category: 'Telur & Gula',
    costPrice: 16200,
    sellPrice: 18000,
    stock: 35,
    minStock: 10,
    dailySalesAvg: 4,
    unit: 'bungkus',
    weight: 1000,
    image: '',
    desc: 'Gula pasir putih bersih dan manis alami kemasan 1 kg.'
  },
  {
    id: 'sembako_7',
    name: 'Mie Instan Goreng (1 Dus Isi 40 Bungkus)',
    category: 'Mie & Dapur',
    costPrice: 109000,
    sellPrice: 118000,
    stock: 12,
    minStock: 4,
    dailySalesAvg: 1.5,
    unit: 'dus',
    weight: 3400,
    variants: 'Mie Goreng, Mie Kuah Soto, Mie Ayam Bawang',
    image: '',
    desc: 'Stok hemat 1 dus utuh isi 40 bungkus. Otomatis memenuhi syarat Gratis Antar ke rumah!'
  },
  {
    id: 'sembako_8',
    name: 'Tepung Terigu Segitiga Biru 1 Kg',
    category: 'Mie & Dapur',
    costPrice: 11500,
    sellPrice: 13500,
    stock: 25,
    minStock: 8,
    dailySalesAvg: 2,
    unit: 'bungkus',
    weight: 1000,
    image: '',
    desc: 'Tepung terigu serbaguna kemasan pabrik 1 kg untuk gorengan & kue.'
  },
  {
    id: 'sembako_9',
    name: 'Sabun Cuci Piring Jeruk Nipis Pouch 680ml',
    category: 'Kebutuhan Rumah',
    costPrice: 10500,
    sellPrice: 13000,
    stock: 25,
    minStock: 6,
    dailySalesAvg: 2,
    unit: 'pouch',
    weight: 700,
    image: '',
    desc: 'Ampuh angkat lemak dapur, hemat dan wangi segar jeruk nipis.'
  }
];

async function loadSembakoStarterPackInPos() {
  if (!confirm('Muat Paket Awal Sembako Online (12 produk sembako + 3 Paket Hemat Dapur lengkap dengan Harga Modal/HPP) dan langsung kirim ke Katalog Pembeli?\n\nAnda bebas mengubah harga, stok, dan foto setiap produk setelah dimuat.')) {
    return;
  }
  state.products = JSON.parse(JSON.stringify(SEMBAKO_ONLINE_POS_STARTER));
  if (!state.storeProfile) state.storeProfile = {};
  state.storeProfile.type = 'Sembako & Kebutuhan Harian';
  if (!state.storeProfile.logo || (!state.storeProfile.logo.startsWith('data:') && !state.storeProfile.logo.startsWith('http'))) {
    state.storeProfile.logo = '🛒';
  }
  saveState({ syncCatalog: false });
  renderAll();
  await syncProductsToTokokuCatalog(true);
}

window.loadSembakoStarterPackInPos = loadSembakoStarterPackInPos;
window.handleCatalogProductImageUpload = handleCatalogProductImageUpload;
window.handleCatalogProductImageUrl = handleCatalogProductImageUrl;
window.clearCatalogProductImage = clearCatalogProductImage;
window.syncProductsToTokokuCatalog = syncProductsToTokokuCatalog;
window.pullFromTokokuCatalog = pullFromTokokuCatalog;
window.importTokokuOrderToCashier = importTokokuOrderToCashier;
window.dismissTokokuOrder = dismissTokokuOrder;

// ==================== KONFIGURASI ASISTEN AI (GEMINI & SMART ENGINE) ====================

const DEFAULT_GEMINI_KEY = 'AQ.Ab8RN6KeEVS6Pd_x0h-pZau8bPAZyItMGgCyVKDiqqScTZM49w';

function getGeminiApiKey() {
  const savedKey = localStorage.getItem('temanusaha_gemini_api_key');
  if (savedKey && savedKey.trim().length > 10) return savedKey.trim();
  return DEFAULT_GEMINI_KEY;
}

function isValidGeminiKey(key) {
  if (!key || typeof key !== 'string') return false;
  const clean = key.trim();
  // Mendukung format kunci Google AI Studio (AIzaSy... maupun AQ...)
  return (clean.startsWith('AIzaSy') || clean.startsWith('AQ.')) && clean.length >= 30;
}

function saveGeminiApiKey() {
  const input = document.getElementById('settings-gemini-key');
  if (!input) return;
  const key = input.value.trim();
  if (!key) {
    localStorage.removeItem('temanusaha_gemini_api_key');
    alert('Kunci API Gemini dikembalikan ke kunci bawaan.');
    updateGeminiKeyUI();
    return;
  }
  localStorage.setItem('temanusaha_gemini_api_key', key);
  updateGeminiKeyUI();
  alert('✓ Kunci API Google Gemini berhasil disimpan dan aktif!');
}
window.saveGeminiApiKey = saveGeminiApiKey;

function updateGeminiKeyUI() {
  const input = document.getElementById('settings-gemini-key');
  const pill = document.getElementById('gemini-status-pill');
  const key = getGeminiApiKey();
  if (input && document.activeElement !== input) {
    input.value = key;
  }
  if (pill) {
    if (isValidGeminiKey(key)) {
      pill.innerText = '● Gemini Cloud Terhubung';
      pill.className = 'text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2.5 py-1 rounded-full';
    } else {
      pill.innerText = '● Penasihat AI Lokal Aktif';
      pill.className = 'text-[10px] bg-blue-100 text-blue-800 font-bold px-2.5 py-1 rounded-full';
    }
  }
}

/**
 * Membangun konteks data toko saat ini untuk dikirim ke Gemini AI.
 */
function buildBusinessContext() {
  const metrics = typeof computeMetrics === 'function' ? computeMetrics() : {};
  const profile = state.storeProfile || {};
  const products = state.products || [];
  const customers = state.customers || [];

  const topProducts = [...products]
    .sort((a, b) => (b.sellPrice - b.costPrice) * (b.dailySalesAvg || 1) - (a.sellPrice - a.costPrice) * (a.dailySalesAvg || 1))
    .slice(0, 5)
    .map(p => `  - ${p.name}: Harga Jual Rp${(p.sellPrice || 0).toLocaleString('id-ID')}, Modal Rp${(p.costPrice || 0).toLocaleString('id-ID')}, Stok ${p.stock} ${p.unit}, Avg ${p.dailySalesAvg || 0} ${p.unit}/hari`)
    .join('\n');

  const criticalStock = products
    .filter(p => p.stock <= (p.minStock || 5))
    .map(p => `  - ${p.name}: Sisa ${p.stock} ${p.unit} (min ${p.minStock || 5})`)
    .join('\n') || '  - (Semua stok dalam batas aman)';

  const totalPiutang = customers.reduce((acc, c) => acc + (c.debt || c.debtAmount || 0), 0);
  const piutangList = customers
    .filter(c => (c.debt || c.debtAmount || 0) > 0)
    .map(c => `  - ${c.name}: Rp${(c.debt || c.debtAmount || 0).toLocaleString('id-ID')}`)
    .slice(0, 5)
    .join('\n') || '  - (Tidak ada piutang)';

  return `DATA TOKO SAAT INI (${new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}):
Nama Toko: ${profile.name || 'Toko TemanUsaha'}
Jenis Usaha: ${profile.type || 'Umum'}
Pemilik: ${profile.ownerName || '-'}

KEUANGAN HARI INI:
- Total Penjualan: Rp${(metrics.totalSales || 0).toLocaleString('id-ID')}
- Modal Barang Terjual (HPP): Rp${(metrics.totalHPP || 0).toLocaleString('id-ID')}
- Laba Kotor: Rp${(metrics.grossProfit || 0).toLocaleString('id-ID')}
- Biaya Operasional: Rp${(metrics.totalOpsExpenses || 0).toLocaleString('id-ID')}
- Uang Pribadi Diambil: Rp${(metrics.totalPersonalDraw || 0).toLocaleString('id-ID')}
- Laba Bersih Riil: Rp${(metrics.netProfit || 0).toLocaleString('id-ID')}
- Uang Kas di Laci (Fisik): Rp${(metrics.cashInHand || 0).toLocaleString('id-ID')}
- Modal di Stok Barang: Rp${(metrics.totalInventoryAssetValue || 0).toLocaleString('id-ID')}

PRODUK TERBAIK:
${topProducts || '  - (Belum ada produk)'}

STOK KRITIS (Perlu segera diisi ulang):
${criticalStock}

PIUTANG PELANGGAN (Total: Rp${totalPiutang.toLocaleString('id-ID')}):
${piutangList}`;
}

/**
 * Memanggil Gemini API jika ada API Key resmi yang valid.
 */
async function callGeminiAPI(userQuestion) {
  const key = getGeminiApiKey();
  if (!isValidGeminiKey(key)) {
    throw new Error('NO_VALID_GEMINI_KEY');
  }

  // Gunakan model gemini-flash-latest dengan header x-goog-api-key resmi
  const apiUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent';
  const businessContext = buildBusinessContext();
  const storeName = (state.storeProfile && state.storeProfile.name) || 'Toko';
  const businessType = (state.storeProfile && state.storeProfile.type) || 'usaha';

  const systemInstruction = `Kamu adalah Asisten TemanUsaha, konsultan bisnis UMKM Indonesia yang cerdas, hangat, dan praktis. Kamu membantu pemilik ${businessType} bernama "${storeName}" untuk membuat keputusan bisnis yang tepat.

Panduan menjawab:
- Selalu gunakan data riil toko yang diberikan — jangan mengarang angka
- Jawab dalam Bahasa Indonesia yang hangat, bersahabat, dan mudah dipahami pemilik warung/toko
- Berikan saran tindakan yang KONKRET, SPESIFIK, dan RASIONAL berdasarkan angka keuangan toko
- Gunakan format yang mudah dibaca: poin-poin tebal, angka rupiah rapi
- Jawab ringkas maksimal 4-5 paragraf

${businessContext}`;

  const requestBody = {
    contents: [{
      parts: [{ text: `${systemInstruction}\n\nPertanyaan pemilik toko: ${userQuestion}` }]
    }],
    generationConfig: {
      temperature: 0.7,
      maxOutputTokens: 800,
    }
  };

  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': key
    },
    body: JSON.stringify(requestBody)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Empty response');
  return text;
}

/**
 * PENASIHAT BISNIS CERDAS LOKAL (SMART EXPERT ENGINE)
 * Menjawab setiap pertanyaan pemilik toko secara interaktif, mendalam, dan relevan
 * menggunakan data riil pembukuan toko saat ini tanpa pernah stagnan atau macet.
 */
function generateSmartBusinessAdvice(question) {
  const metrics = computeMetrics();
  const q = (question || '').toLowerCase();
  const storeName = (state.storeProfile && state.storeProfile.name) || 'Toko Anda';
  const businessType = (state.storeProfile && state.storeProfile.type) || 'Usaha UMKM';

  const marginPct = metrics.totalSales > 0 ? Math.round((metrics.grossProfit / metrics.totalSales) * 100) : 15;

  // 1. PERTANYAAN TENTANG KARYAWAN / PEGAWAI / TAMBAH ORANG
  if (q.includes('karyawan') || q.includes('pegawai') || q.includes('tambah orang') || q.includes('asisten') || q.includes('rekrut')) {
    const estGajiBulan = 1500000;
    const estGajiHari = Math.round(estGajiBulan / 30);
    const targetOmzetTambahanHari = Math.round(estGajiHari / (Math.max(marginPct, 10) / 100));
    const targetOmzetTambahanBulan = targetOmzetTambahanHari * 30;

    const isCapable = metrics.netProfit >= (estGajiHari * 2);

    return `👥 **Analisis Kelayakan Menambah Karyawan di ${storeName}:**

Mari kita hitung secara rasional tanpa tebak-tebakan berdasarkan performa toko hari ini:

• **Laba Bersih Riil Toko Hari Ini:** ${formatRupiah(metrics.netProfit)}
• **Rata-Rata Margin Kotor Toko:** ~${marginPct}%
• **Standar Estimasi Gaji Karyawan:** Rp 1.500.000/bulan (~${formatRupiah(estGajiHari)}/hari)

🎯 **Target Beban Tambahan:**
Untuk menutup biaya gaji ${formatRupiah(estGajiHari)}/hari tanpa memotong keuntungan pemilik, toko Anda harus menghasilkan omzet tambahan minimal:
👉 **${formatRupiah(targetOmzetTambahanHari)}/hari** (atau ~${formatRupiah(targetOmzetTambahanBulan)}/bulan).

💡 **Kesimpulan TemanUsaha:**
${isCapable 
  ? `✅ **Keuangan Toko Cukup Kuat!** Laba bersih harian Anda saat ini (${formatRupiah(metrics.netProfit)}) mampu menopang gaji karyawan, asalkan karyawan tersebut membantu memperluas penjualan.`
  : `⚠️ **Sebaiknya Tunda Dahulu.** Laba bersih harian saat ini (${formatRupiah(metrics.netProfit)}) belum cukup aman untuk menanggung gaji Rp 50.000/hari. Jika dipaksakan merekrut sekarang, gaji karyawan akan memakan modal belanja barang toko Anda.`
}

🎯 **Saran Langkah Praktis:**
1. Sebelum merekrut karyawan tetap, gunakan pencatatan kasir kilat ini agar Anda bisa melayani pembeli lebih cepat sendirian.
2. Jika butuh bantuan saat jam ramai, coba pekerjakan tenaga paruh waktu (part-time) di jam sibuk dengan bayaran per hari, bukan gaji bulanan tetap.
3. Pastikan tugas karyawan fokus menambah penjualan (misal antar pesanan / packing online), bukan sekadar duduk menunggu pembeli.`;
  }

  // 2. PERTANYAAN PRODUK PALING UNTUNG / TERLARIS
  if (q.includes('paling untung') || q.includes('laris') || q.includes('produk mana') || q.includes('terlaris') || q.includes('andalan') || q.includes('terbaik') || (q.includes('produk') && q.includes('untung'))) {
    const sorted = [...state.products].map(p => {
      const marginRp = p.sellPrice - p.costPrice;
      const marginPct = p.sellPrice > 0 ? Math.round((marginRp / p.sellPrice) * 100) : 0;
      const estDailyProfit = marginRp * (p.dailySalesAvg || 1);
      return { ...p, marginRp, marginPct, estDailyProfit };
    }).sort((a, b) => b.estDailyProfit - a.estDailyProfit);

    const top1 = sorted[0] || { name: 'Produk Toko', sellPrice: 0, costPrice: 0, marginPct: 0, estDailyProfit: 0, unit: 'pcs' };
    const top2 = sorted[1] || { name: 'Produk Pilihan', sellPrice: 0, costPrice: 0, marginPct: 0, estDailyProfit: 0, unit: 'pcs' };

    return `🏆 **Produk Bintang Penghasil Laba Terbesar di Toko Anda:**

Berdasarkan data produk dan margin toko ${storeName}:

🥇 **Juara 1: ${top1.name}**
• Harga Jual: ${formatRupiah(top1.sellPrice)} | Modal (HPP): ${formatRupiah(top1.costPrice)}
• Keuntungan Per ${top1.unit}: **${formatRupiah(top1.marginRp)}** (Margin: ${top1.marginPct}%)
• Estimasi Laba Harian: **~${formatRupiah(top1.estDailyProfit)}/hari**

🥈 **Juara 2: ${top2.name}**
• Harga Jual: ${formatRupiah(top2.sellPrice)} | Modal: ${formatRupiah(top2.costPrice)}
• Keuntungan Per ${top2.unit}: **${formatRupiah(top2.marginRp)}** (Margin: ${top2.marginPct}%)

🎯 **Saran TemanUsaha:**
Jangan sampai kedua barang ini kehabisan stok! Inilah mesin uang kas yang membiayai operasional dan keuntungan harian toko Anda. Pajang kedua barang ini di posisi paling mudah dilihat pembeli.`;
  }

  // 3. PERTANYAAN TENTANG LABA / UNTUNG / TIPIS / TURUN
  if (q.includes('laba') || q.includes('untung') || q.includes('tipis') || q.includes('turun') || q.includes('rugi') || q.includes('keuntungan')) {
    const hppPct = 100 - marginPct;
    return `📊 **Diagnosa Laba & Keuntungan Toko Hari Ini:**

• **Total Penjualan (Omzet):** ${formatRupiah(metrics.totalSales)}
• **Modal Barang Terjual (HPP):** ${formatRupiah(metrics.totalHPP)} (${hppPct}% dari omzet)
• **Biaya Operasional Toko:** ${formatRupiah(metrics.totalOpsExpenses)}
• **Laba Bersih Riil:** ${formatRupiah(metrics.netProfit)} (Margin Bersih: ${metrics.totalSales > 0 ? Math.round((metrics.netProfit / metrics.totalSales) * 100) : 0}%)

💡 **Analisis TemanUsaha:**
Margin laba kotor toko Anda saat ini berkisar **${marginPct}%**.
${marginPct < 15 
  ? `Margin toko Anda tergolong tipis (<15%). Hal ini wajar jika mayoritas barang yang laku adalah produk kebutuhan pokok dengan persaingan ketat.`
  : `Margin kotor toko Anda tergolong sehat di atas 15%. Namun pastikan biaya operasional dan uang pribadi tidak menggerus kas toko.`
}

🎯 **Saran Menaikkan Keuntungan:**
1. **Strategi Bundling (Paket Hemat):** Gabungkan barang margin tipis dengan barang pelengkap yang bermargin tebal di atas 25%.
2. **Upselling di Meja Kasir:** Setiap kali ada yang belanja, tawarkan produk pelengkap (seperti kopi, aksesoris, atau cemilan) sebelum mereka membayar.
3. **Tekan Beban Operasional:** Pastikan pengeluaran harian seperti kantong plastik, pulsa toko, dan listrik terkontrol rapi di menu Kasir Cepat.`;
  }

  // 4. PERTANYAAN TENTANG AMBIL UANG PRIBADI / KEBUTUHAN RUMAH
  if (q.includes('pribadi') || q.includes('ambil uang') || q.includes('rumah') || q.includes('keperluan') || q.includes('prive')) {
    if (metrics.isPersonalOverdrawn) {
      return `⚠️ **PERINGATAN: Modal Belanja Toko Sedang Tergerus!**

Catatan keuangan hari ini menunjukkan:
• **Laba Bersih Hari Ini:** ${formatRupiah(metrics.netProfit)}
• **Uang Pribadi yang Sudah Diambil:** ${formatRupiah(metrics.totalPersonalDraw)}
• **Modal Belanja Terpakai (Tergerus):** 🚨 **${formatRupiah(metrics.capitalErosionAmount)}**

💡 **Diagnosa TemanUsaha:**
Pengambilan uang pribadi Anda hari ini sudah melebihi laba bersih toko. Jika mengambil uang lagi, besok toko akan kekurangan uang tunai untuk kulakan/belanja barang dagangan kembali.

🎯 **Tindakan:** Tunda pengambilan uang pribadi. Tingkatkan penjualan tunai hari ini untuk memulihkan modal belanja barang yang tergerus.`;
    } else {
      return `✅ **Status Aman untuk Ambil Uang Pribadi:**

• **Laba Bersih Riil Hari Ini:** ${formatRupiah(metrics.netProfit)}
• **Modal Belanja Barang Terjual (Wajib Diputar):** ${formatRupiah(metrics.lockedRestockFund)} (Terkunci Aman 🔒)
• **Sisa Jatah Uang Pribadi yang Aman:** **${formatRupiah(metrics.safePersonalAllowance)}**

💡 **Diagnosa TemanUsaha:**
Modal belanja barang sudah diamankan. Selama pengambilan uang pribadi tidak melebihi **${formatRupiah(metrics.safePersonalAllowance)}**, perputaran barang toko Anda besok tetap terjamin aman!`;
    }
  }

  // 5. PERTANYAAN TENTANG MODAL TAMBAHAN / 5 JUTA / DANA CADANGAN
  if (q.includes('modal') || q.includes('juta') || q.includes('dana cadangan') || q.includes('alokasi')) {
    const restockEst = metrics.criticalItems.reduce((acc, i) => acc + (i.costEst || 0), 0) || 1200000;
    return `💰 **Rekomendasi Alokasi Modal Usaha untuk ${storeName}:**

Bila Anda memiliki dana modal segar (misal Rp 5.000.000), berikut rumus alokasi paling aman agar toko tidak macet:

1. **Amankan Stok Barang Cepat Laku (40% - ~Rp 2.000.000):**
Gunakan untuk restock barang yang sering dicari pembeli dan hampir habis (${metrics.criticalItems.slice(0, 2).map(i => i.name).join(', ') || 'Barang Andalan'}).

2. **Dana Cadangan Kas Operasional (35% - ~Rp 1.750.000):**
Simpan terpisah di rekening darurat toko untuk antisipasi kenaikan harga grosir dari distributor atau belanja mendadak.

3. **Uji Coba Varian / Produk Baru (15% - ~Rp 750.000):**
Belanja produk tren baru yang sering ditanyakan pelanggan di sekitar Anda tapi belum Anda sediakan.

4. **Hak Tabungan Pribadi Pemilik (10% - ~Rp 500.000):**
Sisihkan sebagai imbalan jerih payah Anda dan simpan di rekening pribadi agar tidak tercampur kas toko.`;
  }

  // 6. PERTANYAAN TENTANG STOK MENIPIS / BELANJA BARANG DULUAN
  if (q.includes('stok') || q.includes('habis') || q.includes('belanja') || q.includes('kulakan') || q.includes('beli barang')) {
    const critList = metrics.criticalItems;
    if (critList.length > 0) {
      const itemsText = critList.slice(0, 4).map(i => `• **${i.name}**: Sisa ${i.stock} ${i.unit} (Perkiraan habis dalam ~${i.daysLeft} hari, estimasi modal: ${formatRupiah(i.costEst)})`).join('\n');
      return `📦 **Daftar Barang yang Wajib Dibelanja Duluan Hari Ini:**

Ada **${critList.length} produk** yang berada di zona merah (hampir habis):

${itemsText}

🎯 **Saran TemanUsaha:**
Prioritaskan belanja barang-barang di atas hari ini juga. Jangan biarkan pelanggan datang dan pulang dengan tangan kosong karena barang andalan habis.`;
    } else {
      return `✅ **Kabar Baik! Stok Barang Toko Anda Dalam Kondisi Aman.**

Tidak ada barang yang mendekati batas minimal stok hari ini.
• **Total Nilai Aset Stok:** ${formatRupiah(metrics.totalInventoryAssetValue)}
• **Barang Slow-Moving (Menumpuk):** ${metrics.slowItems.length} Produk

💡 **Saran Tindakan:**
Fokuskan tenaga hari ini untuk memutar barang yang lambat laku lewat promo paket hemat di menu Ide Promosi & Status WA.`;
    }
  }

  // 7. PERTANYAAN TENTANG PIUTANG / BON PELANGGAN
  if (q.includes('utang') || q.includes('piutang') || q.includes('bon') || q.includes('tagih') || q.includes('tempo')) {
    const totalPiutang = state.customers.reduce((acc, c) => acc + (c.debtAmount || c.debt || 0), 0);
    const urgent = state.customers.filter(c => (c.debtAmount || c.debt || 0) > 0);
    return `📒 **Status Buku Piutang & Bon Pelanggan Toko:**

• **Total Uang Tertahan di Pelanggan:** **${formatRupiah(totalPiutang)}**
• **Jumlah Pelanggan yang Memiliki Bon:** ${urgent.length} Orang

💡 **Saran TemanUsaha:**
Uang piutang adalah modal belanja Anda yang tertahan di luar toko.
Gunakan fitur **"Buku Piutang & WA"** di menu samping untuk mengirim draf pesan pengingat tagihan yang santun lewat WhatsApp agar uang kas toko segera kembali tanpa merusak hubungan silaturahmi.`;
  }

  // 8. PERTANYAAN TENTANG PROMOSI / CARA NAIKKAN PENJUALAN
  if (q.includes('promosi') || q.includes('promo') || q.includes('naikkan omzet') || q.includes('jual') || q.includes('lariskan') || q.includes('status wa')) {
    return `📢 **3 Strategi Praktis Dongkrak Penjualan Toko Hari Ini:**

1. **Paket Promo Bundling (Gabung Barang):**
Gabungkan 1 barang yang sangat dicari dengan 1 barang yang lambat laku dengan sedikit potongan harga. Pembeli merasa untung, dan modal mati toko Anda langsung cair jadi uang kas.

2. **Pajang Barang 'Impulse Buying' di Dekat Kasir:**
Taruh barang-barang kecil bermargin tebal (seperti permen, kopi renceng, sabun cuci, aksesoris) tepat di depan meja kasir saat orang sedang mengantre bayar.

3. **Status WhatsApp Terjadwal:**
Posting foto barang dagangan atau promo toko di WhatsApp status pada 2 jam emas:
• Pukul 07.30 - 09.00 pagi (waktu orang bersiap-siap)
• Pukul 17.00 - 19.30 malam (waktu santai di rumah)
Gunakan kalimat ramah dari menu **"Ide Promosi & Status WA"** di aplikasi ini!`;
  }

  // 9. PERTANYAAN TENTANG APA YANG PERLU DIPERBAIKI / EVALUASI / SARAN
  if (q.includes('perbaiki') || q.includes('evaluasi') || q.includes('masalah') || q.includes('kekurangan') || q.includes('kelemahan') || q.includes('saran') || q.includes('rekomendasi') || q.includes('perlu') || q.includes('harus') || q.includes('gimana') || q.includes('bagaimana') || q.includes('sebaiknya')) {
    const lowMargin = metrics.totalSales > 0 && (metrics.grossProfit / metrics.totalSales) < 0.15;
    const lowCash = metrics.cashInHand < 200000;
    const highDebt = (state.receivables || []).filter(r => r.status !== 'paid').reduce((s, r) => s + (r.amount - (r.paidAmount || 0)), 0);
    const slowProducts = state.products.filter(p => p.stock > 0 && (p.salesHistory || []).reduce((s, h) => s + h.qty, 0) === 0);
    const criticalProducts = state.products.filter(p => p.stock <= (p.minStock || 5));

    const issues = [];
    if (lowMargin) issues.push(`📉 **Margin Terlalu Tipis:** Laba kotor toko baru ${Math.round((metrics.grossProfit / Math.max(metrics.totalSales,1)) * 100)}% dari omzet. Naikan harga jual 5–10% pada produk yang masih bisa bersaing.`);
    if (lowCash) issues.push(`💸 **Kas Fisik Menipis:** Uang di laci hanya ${formatRupiah(metrics.cashInHand)}. Hindari pengeluaran non-produktif dan kejar piutang yang belum terbayar.`);
    if (highDebt > 0) issues.push(`🔴 **Piutang Belum Tertagih: ${formatRupiah(highDebt)}** masih di tangan pelanggan. Kirim pengingat sopan via WA hari ini sebelum tagihan semakin terlambat.`);
    if (slowProducts.length > 0) issues.push(`📦 **${slowProducts.length} Produk Lambat Laku:** ${slowProducts.slice(0,2).map(p=>p.name).join(', ')}. Buatkan bundling promo atau turunkan harga untuk cairkan modal mati.`);
    if (criticalProducts.length > 0) issues.push(`⚠️ **${criticalProducts.length} Produk Stok Kritis:** ${criticalProducts.slice(0,2).map(p=>p.name).join(', ')}. Segera belanja sebelum kehabisan dan kehilangan pembeli.`);

    if (issues.length === 0) {
      return `✅ **Kondisi ${storeName} Terlihat Sehat Hari Ini!**\n\n• Omzet: ${formatRupiah(metrics.totalSales)}\n• Laba Bersih: ${formatRupiah(metrics.netProfit)}\n• Kas di Laci: ${formatRupiah(metrics.cashInHand)}\n\n💡 Tidak ada masalah kritis yang terdeteksi saat ini. Untuk berkembang lebih jauh, fokus pada:\n1. Naikkan omzet dengan rutin posting status WA setiap hari.\n2. Catat semua transaksi agar data makin akurat.\n3. Pastikan stok barang terlaris tidak sampai kosong.`;
    }

    return `🔍 **Evaluasi Kondisi ${storeName} — ${issues.length} Hal Perlu Diperhatikan:**\n\n${issues.join('\n\n')}\n\n🎯 **Saran Prioritas TemanUsaha:**\nFokus selesaikan poin nomor 1 terlebih dahulu, karena itulah yang paling berdampak pada kesehatan keuangan toko Anda saat ini. Tanyakan lebih lanjut jika Anda butuh panduan spesifik untuk setiap poin.`;
  }

  // 10. JAWABAN UMUM / RINGKASAN CERDAS BERBASIS ANGKA RIIL
  return `📊 **Laporan Cerdas Kondisi Usaha ${storeName} Hari Ini:**

• **Total Penjualan (Omzet):** ${formatRupiah(metrics.totalSales)}
• **Modal Pokok Barang (HPP):** ${formatRupiah(metrics.totalHPP)}
• **Laba Bersih Riil:** ${formatRupiah(metrics.netProfit)}
• **Uang Kas Fisik di Laci:** ${formatRupiah(metrics.cashInHand)}
• **Aset Tertahan di Stok:** ${formatRupiah(metrics.totalInventoryAssetValue)}

💡 **Diagnosa TemanUsaha:**
Keuangan toko Anda hari ini berjalan aktif. Untuk mendongkrak keuntungan lebih lanjut, Anda bisa menanyakan hal spesifik seperti:
- *"Apakah saya mampu menambah karyawan?"*
- *"Produk mana yang paling untung?"*
- *"Bolehkah saya ambil uang pribadi hari ini?"*
- *"Stok mana yang harus saya belanja duluan?"*`;
}

// ==================== DATA AWAL DEMO TOKO ====================
const DEFAULT_PRODUCTS = [
  {
    id: 'prod-1',
    name: 'Beras Pandan Wangi 5kg',
    category: 'Sembako',
    costPrice: 68000,
    sellPrice: 78000,
    stock: 5,
    minStock: 12,
    dailySalesAvg: 3.5,
    unit: 'karung'
  },
  {
    id: 'prod-2',
    name: 'Minyak Goreng Sawit 2L',
    category: 'Sembako',
    costPrice: 31000,
    sellPrice: 36000,
    stock: 3,
    minStock: 10,
    dailySalesAvg: 2.8,
    unit: 'pouch'
  },
  {
    id: 'prod-3',
    name: 'Telur Ayam Ras Segar 1kg',
    category: 'Sembako',
    costPrice: 26000,
    sellPrice: 29500,
    stock: 24,
    minStock: 10,
    dailySalesAvg: 6.0,
    unit: 'kg'
  },
  {
    id: 'prod-4',
    name: 'Gula Pasir Kristal 1kg',
    category: 'Sembako',
    costPrice: 16500,
    sellPrice: 18500,
    stock: 18,
    minStock: 8,
    dailySalesAvg: 3.0,
    unit: 'bungkus'
  },
  {
    id: 'prod-5',
    name: 'Kopi Kapal Api Sachet (Renceng)',
    category: 'Minuman',
    costPrice: 12000,
    sellPrice: 15000,
    stock: 35,
    minStock: 10,
    dailySalesAvg: 7.5,
    unit: 'renceng'
  },
  {
    id: 'prod-6',
    name: 'Mi Instan Goreng (Dus isi 40)',
    category: 'Makanan',
    costPrice: 108000,
    sellPrice: 122000,
    stock: 5,
    minStock: 4,
    dailySalesAvg: 1.2,
    unit: 'dus'
  },
  {
    id: 'prod-7',
    name: 'Saus Sambal Botol Jumbo 600ml',
    category: 'Bumbu',
    costPrice: 22000,
    sellPrice: 26000,
    stock: 19,
    minStock: 4,
    dailySalesAvg: 0.15,
    unit: 'botol'
  },
  {
    id: 'prod-8',
    name: 'Tepung Terigu Segitiga Biru 1kg',
    category: 'Bahan Kue',
    costPrice: 11500,
    sellPrice: 13500,
    stock: 14,
    minStock: 6,
    dailySalesAvg: 2.2,
    unit: 'kg'
  }
];

const DEFAULT_CUSTOMERS = [
  {
    id: 'cust-1',
    name: 'Bu Siti (Warung Nasi)',
    phone: '081234567891',
    debtAmount: 450000,
    dueDate: new Date(Date.now() + 86400000 * 1).toISOString().split('T')[0], // Besok
    notes: 'Beras 3 karung + telur 5kg'
  },
  {
    id: 'cust-2',
    name: 'Pak Hendro (Tetangga)',
    phone: '081987654321',
    debtAmount: 175000,
    dueDate: new Date(Date.now() + 86400000 * 3).toISOString().split('T')[0], // 3 hari lagi
    notes: 'Minyak 2L + Kopi 3 renceng'
  },
  {
    id: 'cust-3',
    name: 'Bu Wahyu',
    phone: '085711223344',
    debtAmount: 85000,
    dueDate: new Date().toISOString().split('T')[0], // HARI INI
    notes: 'Gula 3kg + Tepung 2kg'
  }
];

const DEFAULT_TRANSACTIONS = [
  {
    id: 'trx-1',
    time: '07:45',
    type: 'sale',
    customer: 'Pembeli Langsung',
    items: [{ productId: 'prod-1', name: 'Beras Pandan Wangi 5kg', qty: 2, price: 78000, cost: 68000 }],
    totalAmount: 156000,
    totalCost: 136000,
    grossProfit: 20000,
    paymentMethod: 'cash',
    status: 'paid'
  },
  {
    id: 'trx-2',
    time: '09:15',
    type: 'sale',
    customer: 'Pembeli Langsung',
    items: [
      { productId: 'prod-3', name: 'Telur Ayam Ras Segar 1kg', qty: 2, price: 29500, cost: 26000 },
      { productId: 'prod-2', name: 'Minyak Goreng Sawit 2L', qty: 1, price: 36000, cost: 31000 }
    ],
    totalAmount: 95000,
    totalCost: 83000,
    grossProfit: 12000,
    paymentMethod: 'cash',
    status: 'paid'
  },
  {
    id: 'trx-3',
    time: '11:30',
    type: 'expense_ops',
    description: 'Kantong kresek besar 2 ikat + lakban',
    category: 'Plastik & Kemasan',
    totalAmount: 35000
  },
  {
    id: 'trx-4',
    time: '13:00',
    type: 'sale',
    customer: 'Bu Siti (Warung Nasi)',
    items: [
      { productId: 'prod-1', name: 'Beras Pandan Wangi 5kg', qty: 3, price: 78000, cost: 68000 },
      { productId: 'prod-3', name: 'Telur Ayam Ras Segar 1kg', qty: 5, price: 29500, cost: 26000 }
    ],
    totalAmount: 381500,
    totalCost: 334000,
    grossProfit: 47500,
    paymentMethod: 'debt',
    status: 'pending'
  },
  {
    id: 'trx-5',
    time: '14:20',
    type: 'personal_draw',
    description: 'Uang belanja sayur dapur rumah & saku anak',
    category: 'Uang Pribadi',
    totalAmount: 120000
  }
];

// ==================== STATE MANAGEMENT ====================
const DEFAULT_STORE_PROFILE = {
  name: 'Toko TemanUsaha',
  type: 'Sembako & Kebutuhan Harian',
  phone: '',
  address: '',
  logo: '🏪',
  email: ''
};

const DEFAULT_SUBSCRIPTION = {
  plan: 'trial',
  planName: 'Masa Uji Coba Gratis (30 Hari)',
  status: 'active',
  startDate: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
};

let state = {
  initialCash: 1250000,
  products: [],
  customers: [],
  transactions: [],
  cart: [],
  activeTab: 'dashboard',
  inventoryFilter: 'all',
  selectedCustomerForWa: null,
  activeRestockProductId: null,
  storeProfile: { ...DEFAULT_STORE_PROFILE },
  subscription: { ...DEFAULT_SUBSCRIPTION },
  currentUser: null,
  currentPaymentPlan: {
    id: '6_months',
    name: 'Paket Hemat (6 Bulan)',
    amount: 150000
  },
  chatHistory: [
    {
      sender: 'ai',
      time: '08:00',
      text: 'Halo Pak Joko & Bu Ratna! Selamat pagi. Saya sudah membaca buku kas dan stok Toko Berkah Barokah hari ini.\n\nAda hal penting yang ingin ditanyakan seputar laba, uang pribadi, stok kritis, atau harga jual?'
    }
  ]
};

// ==================== INISIALISASI & PERSISTENSI FIREBASE ====================
let unsubscribeFirestore = null;

function setCloudStatus(status, text) {
  const dot = document.getElementById('cloud-status-dot');
  const txt = document.getElementById('cloud-status-text');
  if (!dot || !txt) return;

  if (status === 'connected') {
    dot.className = 'w-2 h-2 rounded-full bg-emerald-500 animate-pulse';
    txt.innerText = text || 'Firebase Terhubung ✓';
  } else if (status === 'syncing') {
    dot.className = 'w-2 h-2 rounded-full bg-blue-500 animate-pulse';
    txt.innerText = text || 'Menyimpan ke Cloud...';
  } else if (status === 'offline') {
    dot.className = 'w-2 h-2 rounded-full bg-amber-500';
    txt.innerText = text || 'Mode Offline (Lokal)';
  } else {
    dot.className = 'w-2 h-2 rounded-full bg-slate-400';
    txt.innerText = text || 'Lokal Saja';
  }
}

// ==================== STORE LANDING PAGE (untuk URL slug toko) ====================

/**
 * Tampilkan halaman profil publik toko ketika seseorang mengakses URL slug toko.
 * Contoh: https://andhyz16.github.io/temanusaha/humairasembako
 */
function showStoreLandingPage(store) {
  // Sembunyikan app shell utama
  const appMain = document.getElementById('main-app-shell');
  if (appMain) appMain.style.display = 'none';
  
  const header = document.getElementById('main-header');
  if (header) header.style.display = 'none';
  
  // Update judul halaman
  document.title = `${store.storeName} - TemanUsaha`;
  
  // Buat overlay landing page toko
  const overlay = document.createElement('div');
  overlay.id = 'store-public-page';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9000;overflow-y:auto;background:#f8fafc;';
  
  const businessEmoji = getBusinessEmoji(store.businessType);
  const baseUrl = window.location.hostname.endsWith('github.io') ? 'https://andhyz16.github.io/temanusaha' : window.location.origin;
  const storeUrl = `${baseUrl}/${store.slug || generateSlug(store.storeName)}`;
  
  overlay.innerHTML = `
    <!-- Header Navigasi TemanUsaha -->
    <div style="background:linear-gradient(135deg,#064e3b,#065f46);padding:12px 16px;display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:10;">
      <a href="${baseUrl}/" style="display:flex;align-items:center;gap:8px;text-decoration:none;">
        <div style="width:32px;height:32px;background:rgba(255,255,255,0.15);border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:18px;">🤝</div>
        <span style="color:white;font-weight:800;font-size:14px;">TemanUsaha</span>
      </a>
      <button onclick="openAuthModal()" style="background:rgba(255,255,255,0.15);color:white;border:1px solid rgba(255,255,255,0.3);padding:6px 14px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;">
        Daftar / Masuk Toko
      </button>
    </div>
    
    <!-- Hero Card Toko -->
    <div style="max-width:480px;margin:0 auto;padding:24px 16px;">
      <div style="background:white;border-radius:20px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);margin-bottom:16px;">
        <!-- Banner Toko -->
        <div style="background:linear-gradient(135deg,#064e3b,#047857,#059669);padding:32px 24px;text-align:center;position:relative;">
          <div style="width:72px;height:72px;background:rgba(255,255,255,0.15);border-radius:16px;display:flex;align-items:center;justify-content:center;font-size:36px;margin:0 auto 12px;border:3px solid rgba(255,255,255,0.3);">
            ${businessEmoji}
          </div>
          <h1 style="color:white;font-size:22px;font-weight:800;margin:0 0 4px;">${store.storeName}</h1>
          <div style="color:rgba(255,255,255,0.8);font-size:13px;">${store.businessType || 'Usaha UMKM'}</div>
          <div style="margin-top:12px;display:inline-flex;align-items:center;gap:6px;background:rgba(255,255,255,0.15);border-radius:20px;padding:4px 12px;">
            <span style="width:8px;height:8px;background:#4ade80;border-radius:50%;display:inline-block;"></span>
            <span style="color:white;font-size:11px;font-weight:600;">Toko Resmi TemanUsaha</span>
          </div>
        </div>
        
        <!-- Info Toko -->
        <div style="padding:20px 24px;">
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${store.phone ? `<div style="display:flex;align-items:center;gap:12px;">
              <div style="width:36px;height:36px;background:#ecfdf5;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:16px;flex-shrink:0;">📱</div>
              <div>
                <div style="font-size:10px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Nomor WhatsApp</div>
                <div style="font-size:14px;font-weight:700;color:#0f172a;">+62${store.phone.replace(/^0/, '')}</div>
              </div>
            </div>` : ''}
            <div style="display:flex;align-items:center;gap:12px;">
              <div style="width:36px;height:36px;background:#ecfdf5;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:16px;flex-shrink:0;">🔗</div>
              <div style="flex:1;min-width:0;">
                <div style="font-size:10px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Alamat Toko Online</div>
                <div style="font-size:11px;color:#059669;font-weight:700;word-break:break-all;">${storeUrl}</div>
              </div>
            </div>
          </div>
          
          <!-- Tombol Hubungi -->
          ${store.phone ? `<a href="https://wa.me/62${store.phone.replace(/^0/, '')}?text=Halo%20${encodeURIComponent(store.storeName)}%2C%20saya%20mau%20bertanya%20tentang%20produk%20Anda" target="_blank" style="display:flex;align-items:center;justify-content:center;gap:8px;margin-top:16px;background:#25D366;color:white;text-decoration:none;padding:12px;border-radius:12px;font-weight:700;font-size:14px;">
            <span>💬</span>
            <span>Hubungi via WhatsApp</span>
          </a>` : ''}
        </div>
      </div>
      
      <!-- Powered by TemanUsaha -->
      <div style="text-align:center;padding:16px;">
        <div style="font-size:11px;color:#94a3b8;margin-bottom:8px;">Toko ini menggunakan aplikasi kasir</div>
        <a href="${baseUrl}/" style="display:inline-flex;align-items:center;gap:8px;background:white;border:1.5px solid #e2e8f0;border-radius:12px;padding:8px 16px;text-decoration:none;">
          <span style="font-size:16px;">🤝</span>
          <div style="text-align:left;">
            <div style="font-size:13px;font-weight:800;color:#064e3b;">TemanUsaha</div>
            <div style="font-size:10px;color:#64748b;">Sahabat Bisnis UMKM Indonesia</div>
          </div>
        </a>
        
        <div style="margin-top:16px;">
          <div style="font-size:12px;color:#64748b;margin-bottom:8px;">Ingin punya toko online seperti ini?</div>
          <button onclick="openAuthModal()" style="background:linear-gradient(135deg,#059669,#047857);color:white;border:none;padding:12px 24px;border-radius:12px;font-size:13px;font-weight:700;cursor:pointer;width:100%;">
            🆓 Daftar Gratis 30 Hari Sekarang!
          </button>
        </div>
      </div>
    </div>
  `;
  
  document.body.prepend(overlay);
  
  // Tampilkan auth modal setelah delay jika user belum login
  if (!state.currentUser) {
    // Jangan buka auth modal otomatis — biarkan user klik sendiri dari tombol
    // Tapi siapkan auth modal agar bisa dibuka
  }
}

/**
 * Tampilkan halaman "Toko Tidak Ditemukan" jika slug tidak ada di database.
 */
function showStoreNotFound(slug) {
  const header = document.getElementById('main-header');
  if (header) header.style.display = 'none';
  
  const appMain = document.getElementById('main-app-shell');
  if (appMain) appMain.style.display = 'none';
  
  document.title = 'Toko Tidak Ditemukan - TemanUsaha';
  
  const overlay = document.createElement('div');
  overlay.id = 'store-not-found-page';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9000;overflow-y:auto;background:#f8fafc;';
  
  const baseUrl = window.location.hostname.endsWith('github.io') ? 'https://andhyz16.github.io/temanusaha' : window.location.origin;
  
  overlay.innerHTML = `
    <div style="background:linear-gradient(135deg,#064e3b,#065f46);padding:12px 16px;display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:10;">
      <a href="${baseUrl}/" style="display:flex;align-items:center;gap:8px;text-decoration:none;">
        <span style="color:white;font-weight:800;font-size:14px;">🤝 TemanUsaha</span>
      </a>
    </div>
    <div style="max-width:400px;margin:60px auto;padding:24px;text-align:center;">
      <div style="font-size:64px;margin-bottom:16px;">🏪</div>
      <h1 style="font-size:20px;font-weight:800;color:#0f172a;margin-bottom:8px;">Toko Tidak Ditemukan</h1>
      <p style="color:#64748b;font-size:14px;margin-bottom:24px;">Toko dengan alamat "<strong>${slug}</strong>" belum terdaftar di TemanUsaha.</p>
      <a href="${baseUrl}/" style="display:inline-flex;align-items:center;gap:8px;background:linear-gradient(135deg,#059669,#047857);color:white;text-decoration:none;padding:12px 24px;border-radius:12px;font-weight:700;font-size:14px;">
        ← Kembali ke Beranda
      </a>
    </div>
  `;
  
  document.body.prepend(overlay);
}

/**
 * Mendapatkan emoji berdasarkan jenis usaha.
 */
function getBusinessEmoji(businessType) {
  const emojiMap = {
    'Sembako & Kebutuhan Harian': '🛒',
    'Toko Pakaian & Fashion': '👗',
    'Pakaian & Fashion': '👗',
    'Warung Makan & Kuliner': '🍜',
    'Warung Makan & Minuman': '🍜',
    'Konter Pulsa & Aksesoris HP': '📱',
    'Elektronik & Gadget': '📱',
    'Toko Bangunan & Perkakas': '🏗️',
    'Bengkel & Sparepart': '🔧',
    'Reseller & Toko Online': '🛍️',
    'Kosmetik & Kecantikan': '💄',
    'Perabot Rumah Tangga': '🏠',
    'Toko Kelontong': '🏪',
    'Apotek & Kesehatan': '💊',
    'Toko Online': '🛍️',
  };
  return emojiMap[businessType] || '🏪';
}

/**
 * Menghasilkan data demo inventaris, transaksi, dan pelanggan yang relevan
 * sesuai dengan jenis usaha yang dipilih oleh pengguna saat pendaftaran.
 */
function getDemoDataForBusinessType(businessType, storeName) {
  const type = businessType || 'Sembako & Kebutuhan Harian';

  if (type === 'Toko Pakaian & Fashion' || type === 'Pakaian & Fashion') {
    return {
      logo: '👗',
      initialCash: 1500000,
      products: [
        { id: 'prod-f-1', name: 'Daster Rayon Motif Premium', category: 'Fashion Wanita', costPrice: 38000, sellPrice: 55000, stock: 8, minStock: 15, dailySalesAvg: 4.0, unit: 'pcs' },
        { id: 'prod-f-2', name: 'Gamis Crinkle Airflow Polos', category: 'Fashion Wanita', costPrice: 75000, sellPrice: 110000, stock: 4, minStock: 10, dailySalesAvg: 2.5, unit: 'pcs' },
        { id: 'prod-f-3', name: 'Hijab Segiempat Voal Premium', category: 'Hijab & Jilbab', costPrice: 16000, sellPrice: 28000, stock: 28, minStock: 12, dailySalesAvg: 5.5, unit: 'pcs' },
        { id: 'prod-f-4', name: 'Celana Kulot Highwaist Linen', category: 'Bawahan', costPrice: 48000, sellPrice: 75000, stock: 6, minStock: 12, dailySalesAvg: 3.0, unit: 'pcs' },
        { id: 'prod-f-5', name: 'Kemeja Flanel Oversize Pria/Wanita', category: 'Atasan', costPrice: 62000, sellPrice: 95000, stock: 5, minStock: 8, dailySalesAvg: 2.0, unit: 'pcs' },
        { id: 'prod-f-6', name: 'Kaos Polos Cotton Combed 30s', category: 'Atasan', costPrice: 28000, sellPrice: 45000, stock: 32, minStock: 15, dailySalesAvg: 6.0, unit: 'pcs' },
        { id: 'prod-f-7', name: 'Rok Plisket Mayung Premium', category: 'Bawahan', costPrice: 40000, sellPrice: 65000, stock: 10, minStock: 8, dailySalesAvg: 2.5, unit: 'pcs' },
        { id: 'prod-f-8', name: 'Mukena Dewasa Katun Rayon Adem', category: 'Perlengkapan Ibadah', costPrice: 72000, sellPrice: 115000, stock: 3, minStock: 6, dailySalesAvg: 1.5, unit: 'set' }
      ],
      customers: [
        { id: 'cust-f-1', name: 'Bu Linda (Reseller Gamis)', phone: '081234567891', debtAmount: 385000, dueDate: new Date(Date.now() + 86400000 * 2).toISOString().split('T')[0], notes: 'Gamis Crinkle 2 + Daster 3' },
        { id: 'cust-f-2', name: 'Mbak Ayu (Pelanggan Tetap)', phone: '081987654321', debtAmount: 140000, dueDate: new Date(Date.now() + 86400000 * 4).toISOString().split('T')[0], notes: 'Kulot Linen 1 + Hijab Voal 2' },
        { id: 'cust-f-3', name: 'Bu RT Wardah', phone: '085711223344', debtAmount: 75000, dueDate: new Date().toISOString().split('T')[0], notes: 'Daster Rayon 1 pcs' }
      ],
      transactions: [
        {
          id: 'trx-f-1',
          time: '09:20',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [{ productId: 'prod-f-1', name: 'Daster Rayon Motif Premium', qty: 2, price: 55000, cost: 38000 }],
          totalAmount: 110000,
          totalCost: 76000,
          grossProfit: 34000,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-f-2',
          time: '11:15',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [
            { productId: 'prod-f-4', name: 'Celana Kulot Highwaist Linen', qty: 1, price: 75000, cost: 48000 },
            { productId: 'prod-f-3', name: 'Hijab Segiempat Voal Premium', qty: 2, price: 28000, cost: 16000 }
          ],
          totalAmount: 131000,
          totalCost: 80000,
          grossProfit: 51000,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-f-3',
          time: '12:30',
          type: 'expense_ops',
          description: 'Plastik polymailer kemasan + hanger baju toko',
          category: 'Plastik & Kemasan',
          totalAmount: 35000
        },
        {
          id: 'trx-f-4',
          time: '14:00',
          type: 'sale',
          customer: 'Bu Linda (Reseller Gamis)',
          items: [
            { productId: 'prod-f-2', name: 'Gamis Crinkle Airflow Polos', qty: 2, price: 110000, cost: 75000 },
            { productId: 'prod-f-1', name: 'Daster Rayon Motif Premium', qty: 3, price: 55000, cost: 38000 }
          ],
          totalAmount: 385000,
          totalCost: 264000,
          grossProfit: 121000,
          paymentMethod: 'debt',
          status: 'pending'
        },
        {
          id: 'trx-f-5',
          time: '15:10',
          type: 'personal_draw',
          description: 'Uang belanja dapur & saku anak',
          category: 'Uang Pribadi',
          totalAmount: 120000
        }
      ]
    };
  }

  if (type === 'Warung Makan & Kuliner' || type === 'Warung Makan & Minuman') {
    return {
      logo: '🍜',
      initialCash: 850000,
      products: [
        { id: 'prod-k-1', name: 'Paket Nasi Ayam Geprek Sambal Bawang', category: 'Makanan Berat', costPrice: 11000, sellPrice: 17000, stock: 25, minStock: 10, dailySalesAvg: 18.0, unit: 'porsi' },
        { id: 'prod-k-2', name: 'Nasi Goreng Spesial Telur Ceplok', category: 'Makanan Berat', costPrice: 9000, sellPrice: 15000, stock: 30, minStock: 10, dailySalesAvg: 15.0, unit: 'porsi' },
        { id: 'prod-k-3', name: 'Mie Ayam Bakso Urat Jumbo', category: 'Mie & Bakso', costPrice: 12000, sellPrice: 18000, stock: 18, minStock: 10, dailySalesAvg: 12.0, unit: 'mangkuk' },
        { id: 'prod-k-4', name: 'Es Teh Manis Jumbo Segar', category: 'Minuman Segar', costPrice: 1800, sellPrice: 5000, stock: 85, minStock: 20, dailySalesAvg: 30.0, unit: 'gelas' },
        { id: 'prod-k-5', name: 'Kopi Susu Gula Aren Cup', category: 'Minuman Segar', costPrice: 5500, sellPrice: 12000, stock: 35, minStock: 15, dailySalesAvg: 10.0, unit: 'cup' },
        { id: 'prod-k-6', name: 'Tempe Mendoan Hangat (Isi 4)', category: 'Camilan & Gorengan', costPrice: 4000, sellPrice: 8000, stock: 20, minStock: 10, dailySalesAvg: 12.0, unit: 'porsi' },
        { id: 'prod-k-7', name: 'Jus Alpukat Kocok Kental', category: 'Minuman Segar', costPrice: 6500, sellPrice: 14000, stock: 14, minStock: 8, dailySalesAvg: 7.0, unit: 'cup' },
        { id: 'prod-k-8', name: 'Kerupuk Kaleng Putih', category: 'Pelengkap', costPrice: 800, sellPrice: 2000, stock: 50, minStock: 15, dailySalesAvg: 20.0, unit: 'buah' }
      ],
      customers: [
        { id: 'cust-k-1', name: 'Pak Joko (Bengkel Sebelah)', phone: '081234567891', debtAmount: 145000, dueDate: new Date(Date.now() + 86400000 * 2).toISOString().split('T')[0], notes: 'Makan siang mingguan bengkel' },
        { id: 'cust-k-2', name: 'Bu Siti (Kantor Kelurahan)', phone: '081987654321', debtAmount: 280000, dueDate: new Date(Date.now() + 86400000 * 3).toISOString().split('T')[0], notes: 'Paket makan siang rapat kelurahan' },
        { id: 'cust-k-3', name: 'Mas Rian (Driver Ojol)', phone: '085711223344', debtAmount: 50000, dueDate: new Date().toISOString().split('T')[0], notes: 'Ayam Geprek + Es Teh' }
      ],
      transactions: [
        {
          id: 'trx-k-1',
          time: '11:45',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [
            { productId: 'prod-k-1', name: 'Paket Nasi Ayam Geprek Sambal Bawang', qty: 2, price: 17000, cost: 11000 },
            { productId: 'prod-k-4', name: 'Es Teh Manis Jumbo Segar', qty: 2, price: 5000, cost: 1800 }
          ],
          totalAmount: 44000,
          totalCost: 25600,
          grossProfit: 18400,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-k-2',
          time: '12:30',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [
            { productId: 'prod-k-2', name: 'Nasi Goreng Spesial Telur Ceplok', qty: 3, price: 15000, cost: 9000 },
            { productId: 'prod-k-6', name: 'Tempe Mendoan Hangat (Isi 4)', qty: 2, price: 8000, cost: 4000 },
            { productId: 'prod-k-4', name: 'Es Teh Manis Jumbo Segar', qty: 3, price: 5000, cost: 1800 }
          ],
          totalAmount: 76000,
          totalCost: 40400,
          grossProfit: 35600,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-k-3',
          time: '13:00',
          type: 'expense_ops',
          description: 'Gas Elpiji 3kg + Minyak Goreng Curah 2kg',
          category: 'Bahan Baku & Dapur',
          totalAmount: 48000
        },
        {
          id: 'trx-k-4',
          time: '13:30',
          type: 'sale',
          customer: 'Bu Siti (Kantor Kelurahan)',
          items: [
            { productId: 'prod-k-1', name: 'Paket Nasi Ayam Geprek Sambal Bawang', qty: 15, price: 17000, cost: 11000 },
            { productId: 'prod-k-4', name: 'Es Teh Manis Jumbo Segar', qty: 15, price: 5000, cost: 1800 }
          ],
          totalAmount: 330000,
          totalCost: 192000,
          grossProfit: 138000,
          paymentMethod: 'debt',
          status: 'pending'
        },
        {
          id: 'trx-k-5',
          time: '14:45',
          type: 'personal_draw',
          description: 'Uang belanja sayur pasar rumah',
          category: 'Uang Pribadi',
          totalAmount: 75000
        }
      ]
    };
  }

  if (type === 'Konter Pulsa & Aksesoris HP' || type === 'Elektronik & Gadget') {
    return {
      logo: '📱',
      initialCash: 1200000,
      products: [
        { id: 'prod-hp-1', name: 'Kabel Data Fast Charging Type-C 3A', category: 'Kabel & Charger', costPrice: 12000, sellPrice: 25000, stock: 15, minStock: 8, dailySalesAvg: 3.5, unit: 'pcs' },
        { id: 'prod-hp-2', name: 'TWS Bluetooth Earbuds Wireless Stereo', category: 'Audio & Headset', costPrice: 55000, sellPrice: 95000, stock: 5, minStock: 6, dailySalesAvg: 1.5, unit: 'unit' },
        { id: 'prod-hp-3', name: 'Tempered Glass Full Lem Layar HP', category: 'Pelindung Layar', costPrice: 6000, sellPrice: 20000, stock: 35, minStock: 15, dailySalesAvg: 5.0, unit: 'pcs' },
        { id: 'prod-hp-4', name: 'Kepala Charger Quick Charge 20W', category: 'Kabel & Charger', costPrice: 25000, sellPrice: 48000, stock: 8, minStock: 6, dailySalesAvg: 2.0, unit: 'pcs' },
        { id: 'prod-hp-5', name: 'Powerbank 10.000 mAh Slim Fast Charge', category: 'Powerbank', costPrice: 78000, sellPrice: 135000, stock: 4, minStock: 5, dailySalesAvg: 1.0, unit: 'unit' },
        { id: 'prod-hp-6', name: 'Handsfree Bass Jack 3.5mm Earphone', category: 'Audio & Headset', costPrice: 8000, sellPrice: 20000, stock: 22, minStock: 10, dailySalesAvg: 3.0, unit: 'pcs' },
        { id: 'prod-hp-7', name: 'Holder HP Motor Waterproof Stang', category: 'Aksesoris Motor', costPrice: 22000, sellPrice: 45000, stock: 7, minStock: 6, dailySalesAvg: 1.8, unit: 'pcs' },
        { id: 'prod-hp-8', name: 'Ring Light Mini HP Selfie Clip', category: 'Aksesoris Foto', costPrice: 14000, sellPrice: 30000, stock: 12, minStock: 6, dailySalesAvg: 1.5, unit: 'pcs' }
      ],
      customers: [
        { id: 'cust-hp-1', name: 'Mas Doni (Driver Kurir)', phone: '081234567891', debtAmount: 180000, dueDate: new Date(Date.now() + 86400000 * 2).toISOString().split('T')[0], notes: 'Powerbank + Holder Motor' },
        { id: 'cust-hp-2', name: 'Pak RT Budi', phone: '081987654321', debtAmount: 95000, dueDate: new Date(Date.now() + 86400000 * 4).toISOString().split('T')[0], notes: 'TWS Earbuds Bluetooth' },
        { id: 'cust-hp-3', name: 'Mbak Dita', phone: '085711223344', debtAmount: 45000, dueDate: new Date().toISOString().split('T')[0], notes: 'Kabel Type C + Pasang Tempered' }
      ],
      transactions: [
        {
          id: 'trx-hp-1',
          time: '10:15',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [
            { productId: 'prod-hp-3', name: 'Tempered Glass Full Lem Layar HP', qty: 1, price: 20000, cost: 6000 },
            { productId: 'prod-hp-1', name: 'Kabel Data Fast Charging Type-C 3A', qty: 1, price: 25000, cost: 12000 }
          ],
          totalAmount: 45000,
          totalCost: 18000,
          grossProfit: 27000,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-hp-2',
          time: '12:00',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [{ productId: 'prod-hp-2', name: 'TWS Bluetooth Earbuds Wireless Stereo', qty: 1, price: 95000, cost: 55000 }],
          totalAmount: 95000,
          totalCost: 55000,
          grossProfit: 40000,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-hp-3',
          time: '13:15',
          type: 'expense_ops',
          description: 'Lakban bening 2 roll + Bubble wrap packing',
          category: 'Packing & Kemasan',
          totalAmount: 28000
        },
        {
          id: 'trx-hp-4',
          time: '14:20',
          type: 'sale',
          customer: 'Mas Doni (Driver Kurir)',
          items: [
            { productId: 'prod-hp-5', name: 'Powerbank 10.000 mAh Slim Fast Charge', qty: 1, price: 135000, cost: 78000 },
            { productId: 'prod-hp-7', name: 'Holder HP Motor Waterproof Stang', qty: 1, price: 45000, cost: 22000 }
          ],
          totalAmount: 180000,
          totalCost: 100000,
          grossProfit: 80000,
          paymentMethod: 'debt',
          status: 'pending'
        },
        {
          id: 'trx-hp-5',
          time: '15:30',
          type: 'personal_draw',
          description: 'Beli makan siang & token listrik rumah',
          category: 'Uang Pribadi',
          totalAmount: 100000
        }
      ]
    };
  }

  if (type === 'Toko Bangunan & Perkakas') {
    return {
      logo: '🏗️',
      initialCash: 2500000,
      products: [
        { id: 'prod-b-1', name: 'Semen Tiga Roda 50kg', category: 'Semen & Pasir', costPrice: 61000, sellPrice: 68000, stock: 40, minStock: 20, dailySalesAvg: 8.0, unit: 'sak' },
        { id: 'prod-b-2', name: 'Cat Tembok Vinilex 5kg Putih', category: 'Cat & Kimia', costPrice: 125000, sellPrice: 145000, stock: 12, minStock: 8, dailySalesAvg: 2.0, unit: 'galon' },
        { id: 'prod-b-3', name: 'Pipa PVC 3/4 inch Maspion AW', category: 'Plumbing & Pipa', costPrice: 26000, sellPrice: 34000, stock: 25, minStock: 15, dailySalesAvg: 4.0, unit: 'batang' },
        { id: 'prod-b-4', name: 'Paku Kayu Campur 5cm - 7cm', category: 'Baut & Paku', costPrice: 16000, sellPrice: 22000, stock: 45, minStock: 15, dailySalesAvg: 5.0, unit: 'kg' },
        { id: 'prod-b-5', name: 'Kuas Cat 3 inch Eterna Gagang Kayu', category: 'Alat Tukang', costPrice: 8500, sellPrice: 14000, stock: 30, minStock: 10, dailySalesAvg: 3.5, unit: 'pcs' },
        { id: 'prod-b-6', name: 'Thinner Super Bintang 1 Liter', category: 'Cat & Kimia', costPrice: 22000, sellPrice: 30000, stock: 18, minStock: 10, dailySalesAvg: 2.5, unit: 'kaleng' },
        { id: 'prod-b-7', name: 'Kunci Pas Ring Set 8-24mm', category: 'Alat Tukang', costPrice: 85000, sellPrice: 130000, stock: 6, minStock: 4, dailySalesAvg: 1.0, unit: 'set' },
        { id: 'prod-b-8', name: 'Saklar Lampu Broco Engkel Single', category: 'Kelistrikan', costPrice: 14000, sellPrice: 21000, stock: 35, minStock: 12, dailySalesAvg: 3.0, unit: 'pcs' }
      ],
      customers: [
        { id: 'cust-b-1', name: 'Pak Mandor Sugeng', phone: '081234567891', debtAmount: 850000, dueDate: new Date(Date.now() + 86400000 * 3).toISOString().split('T')[0], notes: 'Semen 10 sak + Pipa PVC 5 btg' },
        { id: 'cust-b-2', name: 'Tukang Cat Mas Wahyu', phone: '081987654321', debtAmount: 320000, dueDate: new Date(Date.now() + 86400000 * 2).toISOString().split('T')[0], notes: 'Cat Vinilex 2 galon + Kuas' },
        { id: 'cust-b-3', name: 'Pak Haji Usman', phone: '085711223344', debtAmount: 160000, dueDate: new Date().toISOString().split('T')[0], notes: 'Paku 5kg + Kunci set' }
      ],
      transactions: [
        {
          id: 'trx-b-1',
          time: '08:30',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [
            { productId: 'prod-b-1', name: 'Semen Tiga Roda 50kg', qty: 3, price: 68000, cost: 61000 },
            { productId: 'prod-b-4', name: 'Paku Kayu Campur 5cm - 7cm', qty: 2, price: 22000, cost: 16000 }
          ],
          totalAmount: 248000,
          totalCost: 215000,
          grossProfit: 33000,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-b-2',
          time: '10:45',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [
            { productId: 'prod-b-2', name: 'Cat Tembok Vinilex 5kg Putih', qty: 1, price: 145000, cost: 125000 },
            { productId: 'prod-b-5', name: 'Kuas Cat 3 inch Eterna Gagang Kayu', qty: 2, price: 14000, cost: 8500 }
          ],
          totalAmount: 173000,
          totalCost: 142000,
          grossProfit: 31000,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-b-3',
          time: '12:00',
          type: 'expense_ops',
          description: 'Tali rafia gulung besar + kantong semen bekas',
          category: 'Operasional Gudang',
          totalAmount: 35000
        },
        {
          id: 'trx-b-4',
          time: '13:30',
          type: 'sale',
          customer: 'Pak Mandor Sugeng',
          items: [
            { productId: 'prod-b-1', name: 'Semen Tiga Roda 50kg', qty: 10, price: 68000, cost: 61000 },
            { productId: 'prod-b-3', name: 'Pipa PVC 3/4 inch Maspion AW', qty: 5, price: 34000, cost: 26000 }
          ],
          totalAmount: 850000,
          totalCost: 740000,
          grossProfit: 110000,
          paymentMethod: 'debt',
          status: 'pending'
        },
        {
          id: 'trx-b-5',
          time: '15:00',
          type: 'personal_draw',
          description: 'Uang belanja dapur rumah',
          category: 'Uang Pribadi',
          totalAmount: 150000
        }
      ]
    };
  }

  if (type === 'Bengkel & Sparepart') {
    return {
      logo: '🔧',
      initialCash: 1600000,
      products: [
        { id: 'prod-bg-1', name: 'Oli Mesin MPX2 0.8L Matic Honda', category: 'Oli Mesin', costPrice: 46000, sellPrice: 58000, stock: 20, minStock: 10, dailySalesAvg: 4.0, unit: 'botol' },
        { id: 'prod-bg-2', name: 'Oli Shell Advance AX7 10W-40 0.8L', category: 'Oli Mesin', costPrice: 54000, sellPrice: 68000, stock: 15, minStock: 8, dailySalesAvg: 3.0, unit: 'botol' },
        { id: 'prod-bg-3', name: 'Busi Denso Standard U24EPR9', category: 'Busi & Kelistrikan', costPrice: 14000, sellPrice: 25000, stock: 25, minStock: 10, dailySalesAvg: 3.5, unit: 'pcs' },
        { id: 'prod-bg-4', name: 'Kampas Rem Belakang Beat / Vario', category: 'Pengereman', costPrice: 28000, sellPrice: 45000, stock: 12, minStock: 6, dailySalesAvg: 2.0, unit: 'set' },
        { id: 'prod-bg-5', name: 'Ban Tubeless Depan 80/90-14 IRC', category: 'Ban & Velg', costPrice: 165000, sellPrice: 210000, stock: 6, minStock: 4, dailySalesAvg: 1.0, unit: 'buah' },
        { id: 'prod-bg-6', name: 'Cairan Ban Tubeless Anti Bocor 350ml', category: 'Ban & Velg', costPrice: 18000, sellPrice: 30000, stock: 16, minStock: 8, dailySalesAvg: 2.5, unit: 'botol' },
        { id: 'prod-bg-7', name: 'Lampu LED Depan Motor H6 Putih', category: 'Busi & Kelistrikan', costPrice: 24000, sellPrice: 45000, stock: 14, minStock: 6, dailySalesAvg: 2.0, unit: 'pcs' },
        { id: 'prod-bg-8', name: 'Rantai Roda Set Heavy Duty Supra X', category: 'Rantai & Gir', costPrice: 95000, sellPrice: 140000, stock: 5, minStock: 4, dailySalesAvg: 1.0, unit: 'set' }
      ],
      customers: [
        { id: 'cust-bg-1', name: 'Mas Agus (Driver Ojol Grab)', phone: '081234567891', debtAmount: 268000, dueDate: new Date(Date.now() + 86400000 * 2).toISOString().split('T')[0], notes: 'Ban Tubeless Depan + Oli MPX2' },
        { id: 'cust-bg-2', name: 'Pak Wawan (Pelanggan Servis)', phone: '081987654321', debtAmount: 113000, dueDate: new Date(Date.now() + 86400000 * 3).toISOString().split('T')[0], notes: 'Oli Shell + Kampas Rem' },
        { id: 'cust-bg-3', name: 'Mas Fajar', phone: '085711223344', debtAmount: 70000, dueDate: new Date().toISOString().split('T')[0], notes: 'Lampu LED + Busi' }
      ],
      transactions: [
        {
          id: 'trx-bg-1',
          time: '09:00',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [
            { productId: 'prod-bg-1', name: 'Oli Mesin MPX2 0.8L Matic Honda', qty: 1, price: 58000, cost: 46000 },
            { productId: 'prod-bg-3', name: 'Busi Denso Standard U24EPR9', qty: 1, price: 25000, cost: 14000 }
          ],
          totalAmount: 83000,
          totalCost: 60000,
          grossProfit: 23000,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-bg-2',
          time: '11:20',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [
            { productId: 'prod-bg-4', name: 'Kampas Rem Belakang Beat / Vario', qty: 1, price: 45000, cost: 28000 },
            { productId: 'prod-bg-6', name: 'Cairan Ban Tubeless Anti Bocor 350ml', qty: 1, price: 30000, cost: 18000 }
          ],
          totalAmount: 75000,
          totalCost: 46000,
          grossProfit: 29000,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-bg-3',
          time: '12:45',
          type: 'expense_ops',
          description: 'Kain majun pembersih + bensin cuci sparepart',
          category: 'Operasional Bengkel',
          totalAmount: 30000
        },
        {
          id: 'trx-bg-4',
          time: '14:15',
          type: 'sale',
          customer: 'Mas Agus (Driver Ojol Grab)',
          items: [
            { productId: 'prod-bg-5', name: 'Ban Tubeless Depan 80/90-14 IRC', qty: 1, price: 210000, cost: 165000 },
            { productId: 'prod-bg-1', name: 'Oli Mesin MPX2 0.8L Matic Honda', qty: 1, price: 58000, cost: 46000 }
          ],
          totalAmount: 268000,
          totalCost: 211000,
          grossProfit: 57000,
          paymentMethod: 'debt',
          status: 'pending'
        },
        {
          id: 'trx-bg-5',
          time: '16:00',
          type: 'personal_draw',
          description: 'Uang belanja rumah tangga',
          category: 'Uang Pribadi',
          totalAmount: 120000
        }
      ]
    };
  }

  if (type === 'Reseller & Toko Online' || type === 'Kosmetik & Kecantikan' || type === 'Lainnya') {
    return {
      logo: type === 'Kosmetik & Kecantikan' ? '💄' : '🛍️',
      initialCash: 1200000,
      products: [
        { id: 'prod-ol-1', name: 'Paket Brightening Serum Glowing Day/Night', category: 'Skincare', costPrice: 42000, sellPrice: 75000, stock: 15, minStock: 8, dailySalesAvg: 3.0, unit: 'paket' },
        { id: 'prod-ol-2', name: 'Tumbler Stainless Termos 500ml LED Suhu', category: 'Home & Living', costPrice: 32000, sellPrice: 55000, stock: 20, minStock: 10, dailySalesAvg: 3.5, unit: 'pcs' },
        { id: 'prod-ol-3', name: 'Tas Selempang Kanvas Unisex Casual', category: 'Fashion & Tas', costPrice: 38000, sellPrice: 68000, stock: 12, minStock: 6, dailySalesAvg: 2.0, unit: 'pcs' },
        { id: 'prod-ol-4', name: 'Dompet Lipat Kulit Sintetis Slim Pria/Wanita', category: 'Fashion & Tas', costPrice: 22000, sellPrice: 45000, stock: 18, minStock: 8, dailySalesAvg: 2.5, unit: 'pcs' },
        { id: 'prod-ol-5', name: 'Botol Minum 2 Liter Gradasi Motivasi Viral', category: 'Home & Living', costPrice: 19000, sellPrice: 35000, stock: 25, minStock: 10, dailySalesAvg: 4.0, unit: 'pcs' },
        { id: 'prod-ol-6', name: 'Payung Lipat Otomatis Anti Angin & UV', category: 'Home & Living', costPrice: 36000, sellPrice: 60000, stock: 10, minStock: 6, dailySalesAvg: 1.5, unit: 'pcs' },
        { id: 'prod-ol-7', name: 'Kaos Kaki Semata Kaki Ankle (Isi 3 Pasang)', category: 'Fashion & Tas', costPrice: 12000, sellPrice: 25000, stock: 35, minStock: 12, dailySalesAvg: 4.5, unit: 'pack' },
        { id: 'prod-ol-8', name: 'Hand Cream Moisturizer Wangi Buah 30g', category: 'Skincare', costPrice: 8500, sellPrice: 18000, stock: 40, minStock: 15, dailySalesAvg: 5.0, unit: 'tube' }
      ],
      customers: [
        { id: 'cust-ol-1', name: 'Kak Nadia (Pelanggan Shopee/COD)', phone: '081234567891', debtAmount: 198000, dueDate: new Date(Date.now() + 86400000 * 2).toISOString().split('T')[0], notes: 'Paket Serum + Tas Selempang (COD)' },
        { id: 'cust-ol-2', name: 'Reseller Mbak Rini', phone: '081987654321', debtAmount: 165000, dueDate: new Date(Date.now() + 86400000 * 4).toISOString().split('T')[0], notes: 'Tumbler 3 pcs' },
        { id: 'cust-ol-3', name: 'Bu Dosen Mira', phone: '085711223344', debtAmount: 70000, dueDate: new Date().toISOString().split('T')[0], notes: 'Botol 2L + Hand Cream' }
      ],
      transactions: [
        {
          id: 'trx-ol-1',
          time: '10:00',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [{ productId: 'prod-ol-2', name: 'Tumbler Stainless Termos 500ml LED Suhu', qty: 2, price: 55000, cost: 32000 }],
          totalAmount: 110000,
          totalCost: 64000,
          grossProfit: 46000,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-ol-2',
          time: '12:30',
          type: 'sale',
          customer: 'Pembeli Langsung',
          items: [
            { productId: 'prod-ol-1', name: 'Paket Brightening Serum Glowing Day/Night', qty: 1, price: 75000, cost: 42000 },
            { productId: 'prod-ol-8', name: 'Hand Cream Moisturizer Wangi Buah 30g', qty: 2, price: 18000, cost: 8500 }
          ],
          totalAmount: 111000,
          totalCost: 59000,
          grossProfit: 52000,
          paymentMethod: 'cash',
          status: 'paid'
        },
        {
          id: 'trx-ol-3',
          time: '13:45',
          type: 'expense_ops',
          description: 'Polymailer bubble wrap + stiker fragile toko',
          category: 'Packing & Ongkir',
          totalAmount: 35000
        },
        {
          id: 'trx-ol-4',
          time: '15:15',
          type: 'sale',
          customer: 'Kak Nadia (Pelanggan Shopee/COD)',
          items: [
            { productId: 'prod-ol-1', name: 'Paket Brightening Serum Glowing Day/Night', qty: 1, price: 75000, cost: 42000 },
            { productId: 'prod-ol-3', name: 'Tas Selempang Kanvas Unisex Casual', qty: 1, price: 68000, cost: 38000 },
            { productId: 'prod-ol-6', name: 'Payung Lipat Otomatis Anti Angin & UV', qty: 1, price: 55000, cost: 36000 }
          ],
          totalAmount: 198000,
          totalCost: 116000,
          grossProfit: 82000,
          paymentMethod: 'debt',
          status: 'pending'
        },
        {
          id: 'trx-ol-5',
          time: '16:30',
          type: 'personal_draw',
          description: 'Uang belanja harian keluarga',
          category: 'Uang Pribadi',
          totalAmount: 100000
        }
      ]
    };
  }

  // Standar: Sembako & Kebutuhan Harian
  return {
    logo: '🛒',
    initialCash: 1250000,
    products: DEFAULT_PRODUCTS,
    customers: DEFAULT_CUSTOMERS,
    transactions: DEFAULT_TRANSACTIONS
  };
}

// ==================== PUBLIC LANDING PAGE ====================

/**
 * Tampilkan halaman landing publik TemanUsaha saat user belum login
 * Menampilkan beranda resmi dengan fitur, paket sewa, dan tombol daftar/masuk.
 */
function showPublicLandingPage() {
  const appMain = document.getElementById('main-app-shell');
  if (appMain) appMain.style.display = 'none';
  const header = document.getElementById('main-header');
  if (header) header.style.display = 'none';
  const sideMenu = document.getElementById('side-menu-container');
  if (sideMenu) sideMenu.style.display = 'none';

  // Tutup auth modal jika sedang terbuka
  const authModal = document.getElementById('auth-portal-modal');
  if (authModal) {
    authModal.classList.add('hidden');
    authModal.style.display = 'none';
  }

  document.title = 'TemanUsaha - Sahabat Bisnis & Kasir Pintar UMKM Indonesia';

  // Hapus landing page lama jika ada
  const oldLanding = document.getElementById('public-landing-page');
  if (oldLanding) oldLanding.remove();

  // MODE MANDIRI: Tampilkan latar belakang bersih & langsung buka kotak Login Pribadi (tanpa promosi & tanpa form daftar)
  if (STANDALONE_PRIVATE_MODE) {
    const privateBackdrop = document.createElement('div');
    privateBackdrop.id = 'public-landing-page';
    privateBackdrop.style.cssText = 'position:fixed;inset:0;z-index:8000;background:linear-gradient(135deg,#0f172a 0%,#064e3b 60%,#065f46 100%);';
    document.body.prepend(privateBackdrop);
    document.title = 'Login Kasir & Pembukuan - TemanUsaha';
    openAuthModal();
    switchAuthMode('login');
    return;
  }

  const landing = document.createElement('div');
  landing.id = 'public-landing-page';
  landing.style.cssText = 'position:fixed;inset:0;z-index:8000;overflow-y:auto;background:#0f172a;';

  landing.innerHTML = `
    <!-- STICKY NAVBAR -->
    <nav style="position:sticky;top:0;z-index:100;background:rgba(15,23,42,0.95);backdrop-filter:blur(12px);border-bottom:1px solid rgba(255,255,255,0.08);padding:14px 20px;display:flex;align-items:center;justify-content:space-between;">
      <div style="display:flex;align-items:center;gap:10px;cursor:pointer;" onclick="window.scrollTo({top:0,behavior:'smooth'})">
        <div style="width:38px;height:38px;background:linear-gradient(135deg,#059669,#047857);border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:22px;box-shadow:0 4px 12px rgba(5,150,105,0.3);">🤝</div>
        <div>
          <span style="color:white;font-weight:800;font-size:18px;letter-spacing:-0.5px;display:block;line-height:1.2;">TemanUsaha</span>
          <span style="color:#6ee7b7;font-size:10px;font-weight:600;display:block;">Sahabat Bisnis UMKM Indonesia</span>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <button onclick="closeLandingAndLogin()" style="background:rgba(255,255,255,0.08);color:rgba(255,255,255,0.9);border:1px solid rgba(255,255,255,0.15);padding:8px 16px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;transition:all 0.2s;">
          🔑 Masuk Toko
        </button>
        <button onclick="closeLandingAndRegister()" style="background:linear-gradient(135deg,#059669,#047857);color:white;border:none;padding:8px 18px;border-radius:10px;font-size:13px;font-weight:800;cursor:pointer;box-shadow:0 4px 14px rgba(5,150,105,0.4);transition:all 0.2s;">
          ✨ Daftar Gratis
        </button>
      </div>
    </nav>

    <!-- HERO SECTION -->
    <section style="background:linear-gradient(135deg,#0f172a 0%,#064e3b 55%,#065f46 100%);padding:60px 20px 70px;text-align:center;position:relative;overflow:hidden;">
      <div style="position:relative;max-width:640px;margin:0 auto;">
        <div style="display:inline-flex;align-items:center;gap:6px;background:rgba(5,150,105,0.25);border:1px solid rgba(52,211,153,0.4);border-radius:24px;padding:6px 16px;margin-bottom:24px;">
          <span style="color:#4ade80;font-size:12px;">🎁</span>
          <span style="color:#a7f3d0;font-size:12px;font-weight:700;">Gratis 30 Hari Akses Penuh · Tanpa Bayar Dulu</span>
        </div>
        
        <h1 style="color:white;font-size:clamp(28px,6.5vw,48px);font-weight:800;line-height:1.2;margin:0 0 18px;letter-spacing:-1px;">
          Kelola Toko UMKM<br>
          <span style="color:#4ade80;">Lebih Cerdas & Rapi</span>
        </h1>
        <p style="color:rgba(255,255,255,0.8);font-size:clamp(14px,3.5vw,17px);max-width:480px;margin:0 auto 32px;line-height:1.6;">
          Aplikasi kasir, manajemen stok, buku tagihan piutang, dan analisis laba bersih riil berdaya Asisten AI untuk UMKM Indonesia.
        </p>
        
        <div style="display:flex;flex-direction:column;align-items:center;gap:12px;">
          <button onclick="closeLandingAndRegister()" style="background:linear-gradient(135deg,#10b981,#059669);color:white;border:none;padding:16px 36px;border-radius:14px;font-size:16px;font-weight:800;cursor:pointer;box-shadow:0 8px 24px rgba(5,150,105,0.45);width:100%;max-width:320px;transition:all 0.2s;">
            🚀 Coba Gratis 30 Hari Sekarang
          </button>
          <button onclick="closeLandingAndLogin()" style="background:transparent;color:rgba(255,255,255,0.7);border:none;font-size:13px;font-weight:600;cursor:pointer;text-decoration:underline;">
            Sudah punya akun toko? Masuk di sini →
          </button>
        </div>
        
        <!-- Stats Row -->
        <div style="display:flex;justify-content:center;gap:36px;margin-top:44px;flex-wrap:wrap;">
          <div style="text-align:center;">
            <div style="color:#4ade80;font-size:24px;font-weight:800;">100%</div>
            <div style="color:rgba(255,255,255,0.6);font-size:11px;font-weight:600;">Gratis Bulan Pertama</div>
          </div>
          <div style="text-align:center;">
            <div style="color:#4ade80;font-size:24px;font-weight:800;">7+</div>
            <div style="color:rgba(255,255,255,0.6);font-size:11px;font-weight:600;">Jenis Usaha UMKM</div>
          </div>
          <div style="text-align:center;">
            <div style="color:#4ade80;font-size:24px;font-weight:800;">Cloud</div>
            <div style="color:rgba(255,255,255,0.6);font-size:11px;font-weight:600;">Aman Tersinkronisasi</div>
          </div>
        </div>
      </div>
    </section>

    <!-- FITUR UTAMA -->
    <section style="padding:60px 20px;background:#0f172a;">
      <div style="max-width:640px;margin:0 auto;">
        <div style="text-align:center;margin-bottom:36px;">
          <h2 style="color:white;font-size:clamp(20px,5vw,28px);font-weight:800;margin:0 0 8px;">Semua yang Dibutuhkan Toko Anda</h2>
          <p style="color:rgba(255,255,255,0.5);font-size:13px;">Dari kasir harian hingga penasihat AI cerdas, dalam satu aplikasi web</p>
        </div>
        
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
          ${[
            ['💵','Kasir Cepat Transaksi','Catat penjualan tunai, bon, operasional & ambil uang harian dengan kilat.'],
            ['📦','Stok & Belanja Barang','Pantau stok menipis otomatis & ketahui modal belanja barang yang harus diputar.'],
            ['📒','Buku Piutang & WA','Catatan bon pelanggan rapi, lengkapi tombol ingatkan via WhatsApp profesional.'],
            ['📊','Laba Bersih Riil','Hitung laba bersih sesungguhnya setelah HPP dan beban operasional toko.'],
            ['🏷️','Kalkulator Harga','Hitung harga jual eceran & grosir anti-rugi berdasarkan modal pokok.'],
            ['🧠','Asisten AI Gemini','Konsultasi strategi bisnis berbasis data riil transaksi toko Anda.'],
          ].map(([emoji, title, desc]) => `
            <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:16px;padding:18px;">
              <div style="font-size:26px;margin-bottom:10px;">${emoji}</div>
              <div style="color:white;font-weight:700;font-size:13px;margin-bottom:4px;">${title}</div>
              <div style="color:rgba(255,255,255,0.55);font-size:11px;line-height:1.5;">${desc}</div>
            </div>
          `).join('')}
        </div>
      </div>
    </section>

    <!-- DAFTAR PAKET SEWA -->
    <section style="padding:60px 20px;background:linear-gradient(180deg,#0f172a,#0d1a2e);">
      <div style="max-width:640px;margin:0 auto;">
        <div style="text-align:center;margin-bottom:36px;">
          <h2 style="color:white;font-size:clamp(20px,5vw,28px);font-weight:800;margin:0 0 8px;">Paket Sewa Sangat Terjangkau</h2>
          <p style="color:rgba(255,255,255,0.5);font-size:13px;">Biaya mulai setara harga sebungkus rokok per bulan untuk kemudahan toko</p>
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;">
          <!-- Trial Card -->
          <div style="background:linear-gradient(135deg,rgba(5,150,105,0.25),rgba(4,120,87,0.15));border:1.5px solid rgba(52,211,153,0.5);border-radius:16px;padding:22px;text-align:center;">
            <div style="color:#4ade80;font-size:11px;font-weight:800;letter-spacing:0.5px;margin-bottom:4px;">🎁 PROMO PENDAFTAR BARU</div>
            <div style="color:white;font-size:32px;font-weight:800;margin-bottom:2px;">GRATIS</div>
            <div style="color:rgba(255,255,255,0.7);font-size:13px;font-weight:500;">Free 30 Hari Penuh • Tanpa Komitmen • Langsung Aktif</div>
          </div>

          <!-- Paid Plans -->
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;">
            <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-radius:14px;padding:16px;text-align:center;">
              <div style="color:rgba(255,255,255,0.5);font-size:10px;font-weight:700;margin-bottom:4px;">STANDAR</div>
              <div style="color:white;font-size:16px;font-weight:800;">Rp 30.000</div>
              <div style="color:rgba(255,255,255,0.45);font-size:10px;">per bulan</div>
              <div style="color:#a7f3d0;font-size:10px;font-weight:600;margin-top:6px;">1 Bulan</div>
            </div>
            <div style="background:linear-gradient(135deg,rgba(5,150,105,0.2),rgba(4,120,87,0.1));border:1.5px solid rgba(52,211,153,0.45);border-radius:14px;padding:16px;text-align:center;position:relative;">
              <div style="position:absolute;top:-8px;left:50%;transform:translateX(-50%);background:#059669;color:white;font-size:8px;font-weight:800;padding:2px 8px;border-radius:10px;">PALING POPULER</div>
              <div style="color:#4ade80;font-size:10px;font-weight:700;margin-bottom:4px;">HEMAT</div>
              <div style="color:white;font-size:16px;font-weight:800;">Rp 25.000</div>
              <div style="color:rgba(255,255,255,0.45);font-size:10px;">/bulan (Rp 150rb)</div>
              <div style="color:#a7f3d0;font-size:10px;font-weight:600;margin-top:6px;">6 Bulan</div>
            </div>
            <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-radius:14px;padding:16px;text-align:center;">
              <div style="color:rgba(255,255,255,0.5);font-size:10px;font-weight:700;margin-bottom:4px;">EKSLUSIF</div>
              <div style="color:white;font-size:16px;font-weight:800;">Rp 20.000</div>
              <div style="color:rgba(255,255,255,0.45);font-size:10px;">/bulan (Rp 240rb)</div>
              <div style="color:#a7f3d0;font-size:10px;font-weight:600;margin-top:6px;">1 Tahun Penuh</div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- HUBUNGI ADMIN & CTA -->
    <section style="padding:60px 20px;background:#064e3b;text-align:center;">
      <div style="max-width:500px;margin:0 auto;">
        <div style="font-size:42px;margin-bottom:14px;">👑</div>
        <h2 style="color:white;font-size:clamp(20px,5vw,26px);font-weight:800;margin:0 0 10px;">Mulai Sekarang Tanpa Ribet</h2>
        <p style="color:rgba(255,255,255,0.75);font-size:13px;margin-bottom:26px;line-height:1.6;">
          Tidak perlu instalasi aplikasi di Playstore. Cukup buka dari browser Google Chrome HP atau Laptop Anda.
        </p>
        <button onclick="closeLandingAndRegister()" style="background:white;color:#064e3b;border:none;padding:16px 36px;border-radius:14px;font-size:15px;font-weight:800;cursor:pointer;display:block;width:100%;margin-bottom:14px;box-shadow:0 8px 24px rgba(0,0,0,0.25);">
          🚀 Daftarkan Toko Gratis Sekarang
        </button>
        <p style="color:rgba(255,255,255,0.6);font-size:12px;">
          Pertanyaan & Aktivasi Lisensi: 
          <a href="https://wa.me/6282299777924?text=Halo%20Super%20Admin%20TemanUsaha%2C%20saya%20tertarik%20dengan%20aplikasi%20ini..." target="_blank" style="color:#4ade80;text-decoration:none;font-weight:700;">
            WhatsApp Admin (0822-9977-7924) →
          </a>
        </p>
      </div>
    </section>

    <!-- FOOTER -->
    <footer style="background:#0f172a;border-top:1px solid rgba(255,255,255,0.08);padding:24px 20px;text-align:center;">
      <div style="display:flex;align-items:center;justify-content:center;gap:8px;margin-bottom:6px;">
        <span style="font-size:18px;">🤝</span>
        <span style="color:white;font-weight:800;font-size:14px;">TemanUsaha</span>
      </div>
      <p style="color:rgba(255,255,255,0.35);font-size:11px;margin:0;">Sahabat Bisnis UMKM Indonesia · Powered by Andi Zulkifli</p>
    </footer>
  `;

  document.body.prepend(landing);

  // Reset form registrasi
  ['reg-store-name', 'reg-phone', 'reg-email', 'reg-pass', 'reg-pass-confirm'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const regLogoFile = document.getElementById('reg-logo-file');
  if (regLogoFile) regLogoFile.value = '';
  const regBusinessType = document.getElementById('reg-business-type');
  if (regBusinessType) regBusinessType.selectedIndex = 0;
}

/**
 * Menutup landing page dan membuka form registrasi di atasnya.
 */
function closeLandingAndRegister() {
  openAuthModal();
  switchAuthMode('register');
}

/**
 * Menutup landing page dan membuka form login di atasnya.
 */
function closeLandingAndLogin() {
  openAuthModal();
  switchAuthMode('login');
}

// Pastikan fungsi-fungsi tersedia di window global scope
window.showPublicLandingPage = showPublicLandingPage;
window.closeLandingAndRegister = closeLandingAndRegister;
window.closeLandingAndLogin = closeLandingAndLogin;

/**
 * Memuat dan mengisolasi data spesifik milik toko tertentu (produk, pelanggan, transaksi, kas, profil).
 * Menjamin bahwa produk setiap toko (misal Toko Pakaian berisi daster/gamis/hijab, bukan sembako) selalu tampil sesuai.
 */
function loadStoreData(storeObj) {
  if (!storeObj || !storeObj.storeId) return;

  const storeKey = 'temanusaha_store_data_' + storeObj.storeId;
  let storeData = null;
  try {
    const raw = localStorage.getItem(storeKey);
    if (raw) storeData = JSON.parse(raw);
  } catch(e) {}

  // Cek apakah data produk belum ada, atau jenis usahanya tidak cocok (misal Toko Pakaian tapi isinya Beras)
  const isFashionMismatch = (storeObj.businessType === 'Toko Pakaian & Fashion' || storeObj.businessType === 'Pakaian & Fashion') &&
                            (!storeData || !storeData.products || storeData.products.some(p => p.name.includes('Beras') || p.name.includes('Minyak')));

  const isCulinaryMismatch = (storeObj.businessType === 'Warung Makan & Kuliner' || storeObj.businessType === 'Warung Makan & Minuman') &&
                             (!storeData || !storeData.products || storeData.products.some(p => p.name.includes('Beras Pandan') || p.name.includes('Daster')));

  const isHpMismatch = (storeObj.businessType === 'Konter Pulsa & Aksesoris HP' || storeObj.businessType === 'Elektronik & Gadget') &&
                       (!storeData || !storeData.products || storeData.products.some(p => p.name.includes('Beras') || p.name.includes('Daster')));

  const isBuildingMismatch = storeObj.businessType === 'Toko Bangunan & Perkakas' &&
                             (!storeData || !storeData.products || storeData.products.some(p => p.name.includes('Beras') || p.name.includes('Daster')));

  const isBengkelMismatch = storeObj.businessType === 'Bengkel & Sparepart' &&
                            (!storeData || !storeData.products || storeData.products.some(p => p.name.includes('Beras') || p.name.includes('Daster')));

  const needsFreshDemo = !storeData || !storeData.products || storeData.products.length === 0 ||
                         isFashionMismatch || isCulinaryMismatch || isHpMismatch || isBuildingMismatch || isBengkelMismatch;

  if (needsFreshDemo) {
    const demo = getDemoDataForBusinessType(storeObj.businessType, storeObj.storeName);
    storeData = {
      products: demo.products,
      customers: demo.customers,
      transactions: demo.transactions,
      initialCash: demo.initialCash !== undefined && demo.initialCash !== null ? Number(demo.initialCash) : 1250000,
      storeProfile: {
        name: storeObj.storeName,
        type: storeObj.businessType || 'Usaha UMKM',
        phone: storeObj.phone || '',
        email: storeObj.email || '',
        logo: storeObj.logo || demo.logo || '🏪',
        address: storeObj.address || 'Alamat Toko Belum Diatur'
      },
      subscription: {
        plan: 'trial',
        planName: 'Masa Uji Coba Gratis (30 Hari)',
        status: 'active',
        expiresAt: storeObj.expiresAt || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
      }
    };
    try {
      localStorage.setItem(storeKey, JSON.stringify(storeData));
    } catch(e) {}
  }

  // Terapkan data ke state aktif aplikasi
  state.products = storeData.products || [];
  state.customers = storeData.customers || [];
  state.transactions = storeData.transactions || [];
  state.initialCash = storeData.initialCash !== undefined && storeData.initialCash !== null ? Number(storeData.initialCash) : 1250000;
  if (storeData.storeProfile) {
    state.storeProfile = { ...DEFAULT_STORE_PROFILE, ...storeData.storeProfile };
  }
  if (storeData.subscription) {
    state.subscription = { ...DEFAULT_SUBSCRIPTION, ...storeData.subscription };
  }
}

function initApp() {
  // ==================== PEMBERSIHAN OTOMATIS SATU KALI ====================
  // Bersihkan total cache browser lama agar mulai bersih dari 0 toko
  if (!localStorage.getItem('temanusaha_clean_v4')) {
    localStorage.clear();
    localStorage.setItem('temanusaha_clean_v4', 'true');
  }

  // ==================== CEK URL ROUTING (?toko=slug) ====================
  // Jika ada parameter ?toko=namatoko di URL, muat data toko tersebut
  const urlSlug = getTokoSlugFromURL();
  
  // 1. Muat dari LocalStorage dulu untuk respon instan
  const savedState = localStorage.getItem('temanusaha_db_v1');
  if (savedState) {
    try {
      const parsed = JSON.parse(savedState);
      state.initialCash = parsed.initialCash !== undefined && parsed.initialCash !== null ? Number(parsed.initialCash) : 1250000;
      state.products = parsed.products || DEFAULT_PRODUCTS;
      state.customers = parsed.customers || DEFAULT_CUSTOMERS;
      state.transactions = parsed.transactions || DEFAULT_TRANSACTIONS;
      state.chatHistory = parsed.chatHistory || state.chatHistory;
      if (parsed.storeProfile) state.storeProfile = { ...DEFAULT_STORE_PROFILE, ...parsed.storeProfile };
      if (parsed.subscription) state.subscription = { ...DEFAULT_SUBSCRIPTION, ...parsed.subscription };
      if (parsed.currentUser && !DUMMY_IDS.includes(parsed.currentUser.storeId) && !DUMMY_EMAILS.includes(parsed.currentUser.email)) {
        state.currentUser = parsed.currentUser;
      } else {
        state.currentUser = null;
      }
    } catch (e) {
      loadDefaultData();
    }
  } else {
    loadDefaultData();
  }

  // Inisialisasi Akun Super Admin & Bersihkan Sample Member
  initRegisteredAccounts();

  // Muat akun dari sesi login aktif (active_user)
  const activeUserRaw = localStorage.getItem('temanusaha_active_user');
  if (activeUserRaw) {
    try {
      const parsedUser = JSON.parse(activeUserRaw);
      if (!DUMMY_IDS.includes(parsedUser.storeId) && !DUMMY_EMAILS.includes(parsedUser.email)) {
        state.currentUser = parsedUser;
        if (isSuperAdmin(parsedUser)) {
          state.subscription = {
            plan: 'lifetime',
            planName: 'Super Admin Permanen',
            status: 'active',
            expiresAt: '2099-12-31T23:59:59.000Z'
          };
          const hasCustomProfileName = state.storeProfile && state.storeProfile.name &&
            state.storeProfile.name !== 'Pusat TemanUsaha' &&
            state.storeProfile.name !== 'Toko Berkah Mandiri';
          if (!hasCustomProfileName) {
            state.storeProfile = {
              name: STANDALONE_PRIVATE_MODE ? 'Toko Humaira' : 'Pusat TemanUsaha',
              type: STANDALONE_PRIVATE_MODE ? 'Toko Pakaian & Fashion' : 'Super Admin System',
              ownerName: 'Andi Zulkifli',
              phone: '082299777924',
              email: 'andizulkifli28@gmail.com',
              logo: STANDALONE_PRIVATE_MODE ? '🛍️' : '👑',
              address: 'Makassar'
            };
          }
        } else if (parsedUser.storeName) {
          loadStoreData(parsedUser);
        }
      } else {
        state.currentUser = null;
      }
    } catch (e) {
      state.currentUser = null;
    }
  } else {
    state.currentUser = null;
  }

  // ==================== HANDLE URL SLUG ROUTING ====================
  // Jika URL berisi ?toko=slug, buka aplikasi toko tersebut
  if (urlSlug) {
    let accounts = [];
    try {
      const raw = localStorage.getItem('temanusaha_registered_accounts');
      if (raw) accounts = JSON.parse(raw);
    } catch(e) {}
    
    const foundStore = accounts.find(a => a.slug === urlSlug || generateSlug(a.storeName) === urlSlug);
    
    if (foundStore) {
      // Toko ditemukan: LANGSUNG BUKA DASHBOARD APLIKASI KASIR TOKO TERSEBUT
      state.currentUser = foundStore;
      loadStoreData(foundStore);
      
      localStorage.setItem('temanusaha_active_user', JSON.stringify(foundStore));
      document.title = `${foundStore.storeName} - TemanUsaha`;
      
      removeLandingPageAndRestoreApp();
      syncStoreUrl(foundStore);
      renderAll();
    } else {
      // Slug tidak ditemukan di daftar toko
      setTimeout(() => showStoreNotFound(urlSlug), 100);
    }
  }

  // Set default due date to tomorrow
  const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
  const cartDueEl = document.getElementById('cart-due-date');
  if (cartDueEl) cartDueEl.value = tomorrow;

  const newDebtDueEl = document.getElementById('new-debt-due');
  if (newDebtDueEl) newDebtDueEl.value = tomorrow;

  calculatePricingTiers();

  // Tampilan awal: Jika belum login dan bukan kunjungan ke slug toko,
  // TAMPILKAN HALAMAN BERANDA / LANDING PAGE PUBLIK RESMI TEMANUSAHA
  if (!state.currentUser && !urlSlug) {
    showPublicLandingPage();
  } else if (state.currentUser) {
    // Jika sudah ada user login yang sah, buka dashboard dan sinkronkan URL
    removeLandingPageAndRestoreApp();
    syncStoreUrl(state.currentUser);
    renderAll();
  }

  // 2. Hubungkan ke Firebase Firestore Cloud Sync
  if (typeof initFirebase === 'function') {
    initFirebase();
  }
  connectFirestoreSync();
  initTokokuCatalogBridge();
}

function connectFirestoreSync() {
  if (typeof isFirebaseReady === 'undefined' || !isFirebaseReady || !db) {
    setCloudStatus('offline', 'Mode Offline (Lokal)');
    return;
  }

  // PENTING: Hanya sinkronkan data toko jika pengguna SUDAH login dan memiliki storeId sah!
  // Jangan sync sembarangan ke dokumen dummy (seperti toko-berkah) yang berisi data toko lama.
  if (!state.currentUser || (!state.currentUser.storeId && state.currentUser.role !== 'super_admin')) {
    setCloudStatus('connected', 'Firebase Cloud Siap ✓');
    return;
  }
  if (state.currentUser.role === 'super_admin' && !STANDALONE_PRIVATE_MODE) {
    setCloudStatus('connected', 'Firebase Cloud Siap ✓');
    return;
  }

  const storeDocId = (state.currentUser.role === 'super_admin') ? 'store-humaira-main' : state.currentUser.storeId;
  const storeDocRef = db.collection('stores').doc(storeDocId);

  // Real-time listener dari Firestore Cloud untuk toko yang sedang login
  unsubscribeFirestore = storeDocRef.onSnapshot((doc) => {
    if (doc.exists) {
      const data = doc.data();
      state.initialCash = data.initialCash !== undefined ? data.initialCash : state.initialCash;
      state.products = data.products || state.products;
      state.customers = data.customers || state.customers;
      state.transactions = data.transactions || state.transactions;
      state.chatHistory = data.chatHistory || state.chatHistory;
      if (data.storeProfile) state.storeProfile = { ...state.storeProfile, ...data.storeProfile };
      if (data.subscription) state.subscription = { ...state.subscription, ...data.subscription };

      // Update local storage juga
      localStorage.setItem('temanusaha_db_v1', JSON.stringify({
        initialCash: state.initialCash,
        products: state.products,
        customers: state.customers,
        transactions: state.transactions,
        chatHistory: state.chatHistory,
        storeProfile: state.storeProfile,
        subscription: state.subscription,
        currentUser: state.currentUser
      }));

      setCloudStatus('connected', 'Firebase Terhubung ✓');
      renderAll();
    }
  }, (err) => {
    console.warn('Firestore sync error:', err);
    setCloudStatus('offline', 'Offline');
  });
}

function loadDefaultData() {
  state.products = JSON.parse(JSON.stringify(DEFAULT_PRODUCTS));
  state.customers = JSON.parse(JSON.stringify(DEFAULT_CUSTOMERS));
  state.transactions = JSON.parse(JSON.stringify(DEFAULT_TRANSACTIONS));
  state.storeProfile = { ...DEFAULT_STORE_PROFILE };
  state.subscription = { ...DEFAULT_SUBSCRIPTION };
  saveState();
}

function saveState(options = {}) {
  const payload = {
    initialCash: state.initialCash,
    products: state.products,
    customers: state.customers,
    transactions: state.transactions,
    chatHistory: state.chatHistory,
    storeProfile: state.storeProfile,
    subscription: state.subscription,
    currentUser: state.currentUser
  };

  // Simpan ke LocalStorage seketika
  localStorage.setItem('temanusaha_db_v1', JSON.stringify(payload));

  // Simpan juga ke database khusus toko ini agar produknya selalu sesuai
  if (state.currentUser && state.currentUser.storeId && state.currentUser.role !== 'super_admin') {
    const storeKey = 'temanusaha_store_data_' + state.currentUser.storeId;
    localStorage.setItem(storeKey, JSON.stringify(payload));

    // Sinkronkan data ringkasan ke daftar akun registered
    try {
      let accounts = JSON.parse(localStorage.getItem('temanusaha_registered_accounts') || '[]');
      const idx = accounts.findIndex(a => a.storeId === state.currentUser.storeId);
      if (idx !== -1) {
        accounts[idx].productsCount = (state.products || []).length;
        accounts[idx].logo = state.storeProfile.logo;
        accounts[idx].storeName = state.storeProfile.name;
        accounts[idx].businessType = state.storeProfile.type;
        accounts[idx].address = state.storeProfile.address;
        accounts[idx].expiresAt = state.subscription.expiresAt;
        localStorage.setItem('temanusaha_registered_accounts', JSON.stringify(accounts));
      }
    } catch(e) {}
  }

  // Simpan ke Firebase Firestore secara asinkron (termasuk akun utama di Mode Mandiri)
  const canSyncFirestore = typeof isFirebaseReady !== 'undefined' && isFirebaseReady && db && state.currentUser &&
    (state.currentUser.role === 'super_admin' ? STANDALONE_PRIVATE_MODE : !!state.currentUser.storeId);
  if (canSyncFirestore) {
    setCloudStatus('syncing', 'Menyimpan...');
    const storeDocId = (state.currentUser.role === 'super_admin') ? 'store-humaira-main' : state.currentUser.storeId;
    db.collection('stores').doc(storeDocId).set({
      ...payload,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true })
    .then(() => {
      setCloudStatus('connected', 'Cloud Siap ✓');
    })
    .catch((err) => {
      console.warn('Gagal sinkron Firestore:', err);
      setCloudStatus('offline', 'Tersimpan Lokal');
    });
  }

  if (options && options.syncCatalog) {
    scheduleAutoCatalogSync();
  }
}

function confirmResetData() {
  if (confirm('Kembalikan data ke contoh toko UMKM awal? Data catatan yang Anda input baru akan diganti dengan data contoh simulasi.')) {
    loadDefaultData();
    state.cart = [];
    renderAll();
    alert('Data contoh toko berhasil dimuat ulang!');
  }
}

// ==================== FORMATTERS ====================
function formatRupiah(num) {
  if (num === undefined || num === null || isNaN(num)) return 'Rp 0';
  return 'Rp ' + Math.round(num).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

// ==================== LOGIKA PERHITUNGAN BISNIS ====================
function computeMetrics() {
  let totalSales = 0;
  let cashSales = 0;
  let debtSales = 0;
  let totalHPP = 0;
  let totalOpsExpenses = 0;
  let totalPersonalDraw = 0;
  let totalStockPurchases = 0;

  state.transactions.forEach(t => {
    if (t.type === 'sale') {
      totalSales += t.totalAmount;
      totalHPP += t.totalCost;
      if (t.paymentMethod === 'cash') {
        cashSales += t.totalAmount;
      } else {
        debtSales += t.totalAmount;
      }
    } else if (t.type === 'expense_ops') {
      totalOpsExpenses += t.totalAmount;
    } else if (t.type === 'personal_draw') {
      totalPersonalDraw += t.totalAmount;
    } else if (t.type === 'expense_stock') {
      totalStockPurchases += t.totalAmount;
    }
  });

  const grossProfit = totalSales - totalHPP;
  const netProfit = grossProfit - totalOpsExpenses;
  const cashInHand = state.initialCash + cashSales - totalOpsExpenses - totalStockPurchases - totalPersonalDraw;
  const lockedRestockFund = totalHPP;

  const isPersonalOverdrawn = totalPersonalDraw > netProfit;
  const capitalErosionAmount = isPersonalOverdrawn ? totalPersonalDraw - Math.max(0, netProfit) : 0;
  const safePersonalAllowance = Math.max(0, netProfit - totalPersonalDraw);

  // Inventori
  let totalInventoryAssetValue = 0;
  const criticalItems = [];
  const slowItems = [];

  state.products.forEach(p => {
    totalInventoryAssetValue += (p.costPrice * p.stock);
    const daysRemaining = p.dailySalesAvg > 0 ? (p.stock / p.dailySalesAvg) : 999;
    
    if (p.stock <= p.minStock || daysRemaining <= 3) {
      criticalItems.push({
        ...p,
        daysRemaining: Math.round(daysRemaining * 10) / 10,
        suggestedQty: Math.max(p.minStock * 2 - p.stock, 5),
        costEst: Math.max(p.minStock * 2 - p.stock, 5) * p.costPrice
      });
    }

    if (p.dailySalesAvg < 0.5 && p.stock >= p.minStock) {
      slowItems.push({
        ...p,
        lockedCapital: p.stock * p.costPrice
      });
    }
  });

  // Piutang
  const todayStr = new Date().toISOString().split('T')[0];
  let totalReceivable = 0;
  let urgentDebts = [];

  state.customers.forEach(c => {
    if (c.debtAmount > 0) {
      totalReceivable += c.debtAmount;
      const isDueToday = c.dueDate === todayStr;
      const isOverdue = c.dueDate < todayStr;
      const diffDays = Math.ceil((new Date(c.dueDate) - new Date(todayStr)) / (1000 * 60 * 60 * 24));
      const isDueSoon = diffDays > 0 && diffDays <= 2;

      if (isDueToday || isOverdue || isDueSoon) {
        urgentDebts.push({ ...c, isDueToday, isOverdue, isDueSoon, diffDays });
      }
    }
  });

  return {
    totalSales,
    cashSales,
    debtSales,
    totalHPP,
    grossProfit,
    totalOpsExpenses,
    netProfit,
    cashInHand,
    lockedRestockFund,
    totalPersonalDraw,
    isPersonalOverdrawn,
    capitalErosionAmount,
    safePersonalAllowance,
    totalInventoryAssetValue,
    criticalItems,
    slowItems,
    totalReceivable,
    urgentDebts
  };
}

// ==================== RENDER SEMUA TAMPILAN ====================
function renderAll() {
  const metrics = computeMetrics();

  // Top header pill & Drawer cash pill
  const headerCash = document.getElementById('header-cash-in-hand');
  if (headerCash) headerCash.innerText = formatRupiah(metrics.cashInHand);

  const drawerCash = document.getElementById('drawer-cash-in-hand');
  if (drawerCash) drawerCash.innerText = formatRupiah(metrics.cashInHand);

  // Badges (Header & Drawer)
  const badgeCrit = document.getElementById('badge-critical-stock');
  const drawerCrit = document.getElementById('drawer-badge-critical');
  if (metrics.criticalItems.length > 0) {
    if (badgeCrit) { badgeCrit.innerText = metrics.criticalItems.length; badgeCrit.classList.remove('hidden'); }
    if (drawerCrit) { drawerCrit.innerText = `${metrics.criticalItems.length} Kritis`; drawerCrit.classList.remove('hidden'); }
  } else {
    if (badgeCrit) badgeCrit.classList.add('hidden');
    if (drawerCrit) drawerCrit.classList.add('hidden');
  }

  const badgeDebt = document.getElementById('badge-urgent-debt');
  const drawerDebt = document.getElementById('drawer-badge-debt');
  if (metrics.urgentDebts.length > 0) {
    if (badgeDebt) { badgeDebt.innerText = metrics.urgentDebts.length; badgeDebt.classList.remove('hidden'); }
    if (drawerDebt) { drawerDebt.innerText = `${metrics.urgentDebts.length} Bon`; drawerDebt.classList.remove('hidden'); }
  } else {
    if (badgeDebt) badgeDebt.classList.add('hidden');
    if (drawerDebt) drawerDebt.classList.add('hidden');
  }

  renderDashboard(metrics);
  renderCashierProducts();
  renderCart();
  renderInventory(metrics);
  renderDebts(metrics);
  renderMarketingOptions();
  renderStoreProfile();
  updateSubscriptionUI();
}

// ==================== TAB 1: RENDER DASHBOARD ====================
function renderDashboard(metrics) {
  // 1. Health Status Banner
  const bannerEl = document.getElementById('health-banner');
  if (metrics.isPersonalOverdrawn) {
    bannerEl.className = 'rounded-2xl p-4 sm:p-5 border bg-red-50 border-red-200 text-red-950 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm';
    bannerEl.innerHTML = `
      <div class="flex items-start space-x-3">
        <span class="text-2xl">⚠️</span>
        <div>
          <h4 class="font-extrabold text-sm sm:text-base text-red-900">Perhatian: Modal Belanja Barang Toko Sedang Tergerus!</h4>
          <p class="text-xs text-red-800 mt-0.5">
            Pengambilan uang pribadi hari ini (${formatRupiah(metrics.totalPersonalDraw)}) lebih besar dari laba bersih (${formatRupiah(metrics.netProfit)}).
            Ada <strong>${formatRupiah(metrics.capitalErosionAmount)} uang modal belanja barang yang terpakai</strong>.
          </p>
        </div>
      </div>
      <button onclick="switchTab('cashier'); setCashierMode('sale');" class="whitespace-nowrap px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm">
        + Tingkatkan Penjualan Tunai
      </button>
    `;
  } else {
    bannerEl.className = 'rounded-2xl p-4 sm:p-5 border bg-emerald-50 border-emerald-200 text-emerald-950 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm';
    bannerEl.innerHTML = `
      <div class="flex items-start space-x-3">
        <span class="text-2xl">🛡️</span>
        <div>
          <h4 class="font-extrabold text-sm sm:text-base text-emerald-900">Keuangan Toko Sehat: Modal Belanja Barang Aman Terjaga</h4>
          <p class="text-xs text-emerald-800 mt-0.5">
            Modal barang terjual (${formatRupiah(metrics.lockedRestockFund)}) aman terisolasi. Anda memiliki sisa uang dingin <strong>${formatRupiah(metrics.safePersonalAllowance)}</strong> yang boleh diambil untuk keperluan pribadi.
          </p>
        </div>
      </div>
      <button onclick="switchTab('assistant')" class="whitespace-nowrap px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition-all shadow-sm">
        Konsultasi dengan TemanUsaha
      </button>
    `;
  }

  // 2. 4 Kartu Finansial
  document.getElementById('metric-cash-in-hand').innerText = formatRupiah(metrics.cashInHand);
  const cashBreakdownEl = document.getElementById('metric-cash-breakdown');
  if (cashBreakdownEl) {
    const flowInfo = getCashFlowBreakdown();
    cashBreakdownEl.innerText = `Modal ${formatRupiah(state.initialCash || 0)} − Belanja ${formatRupiah(flowInfo.totalStock)} − Biaya ${formatRupiah(flowInfo.totalOps)} + Tunai ${formatRupiah(flowInfo.cashSales)}`;
  }
  document.getElementById('metric-locked-fund').innerText = formatRupiah(metrics.lockedRestockFund);
  document.getElementById('metric-safe-draw').innerText = formatRupiah(metrics.safePersonalAllowance);
  document.getElementById('metric-personal-draw').innerText = formatRupiah(metrics.totalPersonalDraw);

  const drawNoteEl = document.getElementById('metric-personal-draw-note');
  const drawCardEl = document.getElementById('card-personal-draw');
  if (metrics.isPersonalOverdrawn) {
    drawCardEl.className = 'bg-red-50/70 rounded-2xl p-4 sm:p-5 border border-red-300 shadow-sm flex flex-col justify-between';
    drawNoteEl.className = 'text-xs text-red-700 font-bold mt-1';
    drawNoteEl.innerText = `Melebihi laba! Tergerus ${formatRupiah(metrics.capitalErosionAmount)}`;
  } else {
    drawCardEl.className = 'bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm flex flex-col justify-between';
    drawNoteEl.className = 'text-xs text-slate-500 mt-1';
    drawNoteEl.innerText = `Sisa hak ambil hari ini: ${formatRupiah(metrics.safePersonalAllowance)}`;
  }

  // 3. 3 Kotak Peringatan Pagi Hari
  const briefContainer = document.getElementById('morning-brief-container');
  let briefHtml = '';

  // Box A: Stok Kritis
  if (metrics.criticalItems.length > 0) {
    const item = metrics.criticalItems[0];
    briefHtml += `
      <div class="bg-amber-50 rounded-2xl p-4 border border-amber-200 flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-xs font-bold text-amber-800 uppercase tracking-wide">📦 Stok Menipis</span>
            <span class="text-[10px] font-bold bg-amber-200 text-amber-900 px-2 py-0.5 rounded-full">${metrics.criticalItems.length} Produk</span>
          </div>
          <p class="text-xs text-amber-900 leading-relaxed">
            <strong>${item.name}</strong> sisa ${item.stock} ${item.unit}. Diperkirakan habis dalam <strong>${item.daysRemaining} hari</strong>.
          </p>
        </div>
        <button onclick="switchTab('inventory'); filterInventory('critical');" class="mt-3 text-xs font-bold text-amber-900 hover:text-amber-950 flex items-center space-x-1">
          <span>Lihat daftar belanja barang</span>
          <span>→</span>
        </button>
      </div>
    `;
  } else {
    briefHtml += `
      <div class="bg-slate-50 rounded-2xl p-4 border border-slate-200 flex flex-col justify-between">
        <div>
          <span class="text-xs font-bold text-slate-700 uppercase tracking-wide">📦 Persediaan Barang</span>
          <p class="text-xs text-slate-600 mt-1">Seluruh stok barang utama saat ini dalam jumlah aman.</p>
        </div>
        <button onclick="switchTab('inventory')" class="mt-3 text-xs font-bold text-emerald-700 hover:underline">Cek etalase →</button>
      </div>
    `;
  }

  // Box B: Piutang Jatuh Tempo
  if (metrics.urgentDebts.length > 0) {
    const debt = metrics.urgentDebts[0];
    const statusLabel = debt.isOverdue ? 'Sudah lewat jatuh tempo!' : debt.isDueToday ? 'Jatuh tempo HARI INI' : `Tempo dlm ${debt.diffDays} hari`;
    briefHtml += `
      <div class="bg-red-50 rounded-2xl p-4 border border-red-200 flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-xs font-bold text-red-800 uppercase tracking-wide">⏰ Tagihan Bon Pelanggan</span>
            <span class="text-[10px] font-bold bg-red-200 text-red-900 px-2 py-0.5 rounded-full">${metrics.urgentDebts.length} Tagihan</span>
          </div>
          <p class="text-xs text-red-900 leading-relaxed">
            <strong>${debt.name}</strong> (${formatRupiah(debt.debtAmount)}): <span class="font-bold underline">${statusLabel}</span>.
          </p>
        </div>
        <button onclick="openWaModal('${debt.id}')" class="mt-3 text-xs font-bold text-emerald-700 hover:text-emerald-800 flex items-center space-x-1">
          <span>💬 Ingatkan via WA sekarang</span>
          <span>→</span>
        </button>
      </div>
    `;
  } else {
    briefHtml += `
      <div class="bg-slate-50 rounded-2xl p-4 border border-slate-200 flex flex-col justify-between">
        <div>
          <span class="text-xs font-bold text-slate-700 uppercase tracking-wide">⏰ Piutang Pelanggan</span>
          <p class="text-xs text-slate-600 mt-1">Tidak ada piutang yang menunggak atau jatuh tempo hari ini.</p>
        </div>
        <button onclick="switchTab('debts')" class="mt-3 text-xs font-bold text-emerald-700 hover:underline">Buka buku bon →</button>
      </div>
    `;
  }

  // Box C: Analisis Biaya Operasional / Modal Lambat Laku
  if (metrics.slowItems.length > 0) {
    const slow = metrics.slowItems[0];
    briefHtml += `
      <div class="bg-blue-50 rounded-2xl p-4 border border-blue-200 flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-xs font-bold text-blue-800 uppercase tracking-wide">🐢 Modal Tertahan</span>
            <span class="text-[10px] font-bold bg-blue-200 text-blue-900 px-2 py-0.5 rounded-full">Slow Moving</span>
          </div>
          <p class="text-xs text-blue-900 leading-relaxed">
            Ada modal tertahan di <strong>${slow.name}</strong> (${formatRupiah(slow.lockedCapital)}). Putar uang dengan promo bundling.
          </p>
        </div>
        <button onclick="switchTab('marketing')" class="mt-3 text-xs font-bold text-blue-700 hover:text-blue-900 flex items-center space-x-1">
          <span>📢 Buat promo cuci gudang</span>
          <span>→</span>
        </button>
      </div>
    `;
  } else {
    briefHtml += `
      <div class="bg-slate-50 rounded-2xl p-4 border border-slate-200 flex flex-col justify-between">
        <div>
          <span class="text-xs font-bold text-slate-700 uppercase tracking-wide">💡 Biaya Operasional</span>
          <p class="text-xs text-slate-600 mt-1">Pengeluaran operasional hari ini ${formatRupiah(metrics.totalOpsExpenses)}. Terkendali.</p>
        </div>
        <button onclick="switchTab('assistant')" class="mt-3 text-xs font-bold text-emerald-700 hover:underline">Tanya evaluasi biaya →</button>
      </div>
    `;
  }
  briefContainer.innerHTML = briefHtml;

  // 4. Detail Bar
  const flowBreakdown = getCashFlowBreakdown();
  const detailInitEl = document.getElementById('detail-initial-cash');
  if (detailInitEl) detailInitEl.innerText = formatRupiah(state.initialCash || 0);
  const detailStockEl = document.getElementById('detail-total-stock');
  if (detailStockEl) detailStockEl.innerText = formatRupiah(flowBreakdown.totalStock);
  const detailCashEl = document.getElementById('detail-cash-in-hand');
  if (detailCashEl) detailCashEl.innerText = formatRupiah(metrics.cashInHand);

  document.getElementById('detail-total-sales').innerText = formatRupiah(metrics.totalSales);
  document.getElementById('detail-sales-split').innerText = `${formatRupiah(metrics.cashSales)} Tunai / ${formatRupiah(metrics.debtSales)} Bon`;
  document.getElementById('detail-total-hpp').innerText = `HPP: ${formatRupiah(metrics.totalHPP)}`;
  document.getElementById('detail-gross-profit').innerText = `Laba kotor: ${formatRupiah(metrics.grossProfit)}`;
  
  const marginPct = metrics.totalSales > 0 ? Math.round((metrics.grossProfit / metrics.totalSales) * 100) : 0;
  document.getElementById('detail-gross-margin').innerText = `Margin: ${marginPct}%`;
  document.getElementById('detail-total-ops').innerText = formatRupiah(metrics.totalOpsExpenses);
  document.getElementById('detail-net-profit').innerText = formatRupiah(metrics.netProfit);

  // 5. Tabel Transaksi Terakhir (dengan filter tab Semua / Omzet / Belanja / Pengeluaran / Prive)
  renderDashboardTransactionsTable();
}

let dashboardTxFilter = 'all';

function setDashboardTxFilter(filter) {
  dashboardTxFilter = filter || 'all';
  renderDashboardTransactionsTable();
}

function renderDashboardTransactionsTable() {
  const allTx = state.transactions || [];
  const counts = {
    all: allTx.length,
    sale: allTx.filter(t => t.type === 'sale').length,
    expense_stock: allTx.filter(t => t.type === 'expense_stock').length,
    expense_ops: allTx.filter(t => t.type === 'expense_ops').length,
    personal_draw: allTx.filter(t => t.type === 'personal_draw').length
  };

  const countMap = [
    ['tx-count-all', counts.all],
    ['tx-count-sale', counts.sale],
    ['tx-count-stock', counts.expense_stock],
    ['tx-count-ops', counts.expense_ops],
    ['tx-count-draw', counts.personal_draw]
  ];
  countMap.forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.innerText = val;
  });

  const activeStyles = {
    all: 'px-3 py-1.5 rounded-full font-bold bg-slate-900 text-white transition-colors',
    sale: 'px-3 py-1.5 rounded-full font-bold bg-emerald-600 text-white transition-colors',
    expense_stock: 'px-3 py-1.5 rounded-full font-bold bg-amber-600 text-white transition-colors',
    expense_ops: 'px-3 py-1.5 rounded-full font-bold bg-red-600 text-white transition-colors',
    personal_draw: 'px-3 py-1.5 rounded-full font-bold bg-purple-600 text-white transition-colors'
  };
  const idleClass = 'px-3 py-1.5 rounded-full font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors';

  ['all', 'sale', 'expense_stock', 'expense_ops', 'personal_draw'].forEach(key => {
    const btn = document.getElementById(`tx-tab-${key}`);
    if (btn) btn.className = dashboardTxFilter === key ? activeStyles[key] : idleClass;
  });

  const filtered = dashboardTxFilter === 'all'
    ? allTx
    : allTx.filter(t => t.type === dashboardTxFilter);

  const summaryEl = document.getElementById('tx-filter-summary');
  if (summaryEl) {
    const sumNominal = filtered.reduce((acc, t) => acc + (Number(t.totalAmount) || 0), 0);
    const labelMap = {
      all: 'Total transaksi',
      sale: 'Total omzet',
      expense_stock: 'Total belanja barang',
      expense_ops: 'Total pengeluaran',
      personal_draw: 'Total uang pribadi'
    };
    summaryEl.innerText = `${labelMap[dashboardTxFilter] || 'Total'}: ${formatRupiah(sumNominal)}`;
  }

  const tbody = document.getElementById('transactions-table-body');
  if (!tbody) return;

  if (filtered.length === 0) {
    const emptyMsg = {
      all: 'Belum ada transaksi tercatat.',
      sale: 'Belum ada omzet penjualan tercatat. Klik "+ Catat Penjualan" saat ada barang laku.',
      expense_stock: 'Belum ada belanja barang tercatat. Tambah stok di menu Stok & Belanja Barang.',
      expense_ops: 'Belum ada pengeluaran operasional (bensin, plastik, listrik dll). Klik "+ Catat Pengeluaran".',
      personal_draw: 'Belum ada pengambilan uang pribadi (prive).'
    };
    tbody.innerHTML = `<tr><td colspan="7" class="text-center py-6 text-slate-400">${emptyMsg[dashboardTxFilter] || 'Tidak ada data.'}</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.slice().reverse().map((t, revIdx) => {
    if (!t.id) t.id = 'trx-auto-' + Date.now() + '-' + revIdx;
    let typeBadge = '';
    let profitBadge = '';
    let desc = '';

    if (t.type === 'sale') {
      typeBadge = `<span class="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold text-[10px]">Penjualan</span>`;
      profitBadge = `<span class="text-emerald-600 font-bold">+${formatRupiah(t.grossProfit)} (Laba)</span>`;
      desc = (t.items || []).map(i => `${i.name} (${i.qty})`).join(', ') + ` • <em>${t.customer}</em>`;
    } else if (t.type === 'expense_ops') {
      typeBadge = `<span class="bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-bold text-[10px]">Pengeluaran</span>`;
      profitBadge = `<span class="text-red-500 font-semibold">-${formatRupiah(t.totalAmount)} (Biaya)</span>`;
      desc = `${t.description} (${t.category || 'Operasional'})`;
    } else if (t.type === 'personal_draw') {
      typeBadge = `<span class="bg-purple-100 text-purple-800 px-2 py-0.5 rounded-full font-bold text-[10px]">Uang Pribadi</span>`;
      profitBadge = `<span class="text-purple-600 font-semibold">-${formatRupiah(t.totalAmount)} (Prive)</span>`;
      desc = `${t.description}`;
    } else if (t.type === 'expense_stock') {
      typeBadge = `<span class="bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-bold text-[10px]">Belanja Barang</span>`;
      profitBadge = `<span class="text-amber-700 font-semibold">Aset Masuk Gudang</span>`;
      desc = `${t.description}`;
    }

    const methodLabel = t.paymentMethod === 'debt' ? '<span class="text-amber-700 font-bold">Bon/Tempo</span>' : (t.type === 'sale' ? 'Tunai' : '-');

    return `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-2.5 px-4 text-slate-500 whitespace-nowrap">${t.time || '12:00'}</td>
        <td class="py-2.5 px-4 whitespace-nowrap">${typeBadge}</td>
        <td class="py-2.5 px-4 text-slate-800 max-w-xs truncate">${desc}</td>
        <td class="py-2.5 px-4 whitespace-nowrap">${methodLabel}</td>
        <td class="py-2.5 px-4 text-right font-bold text-slate-900 whitespace-nowrap">${formatRupiah(t.totalAmount)}</td>
        <td class="py-2.5 px-4 text-right whitespace-nowrap">${profitBadge}</td>
        <td class="py-2.5 px-4 text-center whitespace-nowrap">
          <button type="button" onclick="openEditTransactionModal('${t.id}')" class="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-bold">
            ✏️ Edit
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

let editTxItemsDraft = [];

function findProductForTxItem(item) {
  if (!item) return null;
  if ((item.name || '').startsWith('Pelunasan Bon:')) return null;
  if (item.productId) {
    const byPid = state.products.find(p => p.id === item.productId);
    if (byPid) return byPid;
  }
  if (item.id) {
    const byId = state.products.find(p => p.id === item.id);
    if (byId) return byId;
  }
  const targetName = String(item.name || '').trim().toLowerCase();
  if (!targetName) return null;
  return state.products.find(p => String(p.name || '').trim().toLowerCase() === targetName) || null;
}

function openEditTransactionModal(txId) {
  const tx = (state.transactions || []).find(t => t.id === txId);
  if (!tx) return;

  const modal = document.getElementById('modal-edit-tx');
  if (!modal) return;

  const titleMap = {
    sale: 'Edit Transaksi Penjualan (Omzet)',
    expense_ops: 'Edit Pengeluaran Operasional',
    expense_stock: 'Edit Belanja Barang (Stok)',
    personal_draw: 'Edit Uang Pribadi (Prive)'
  };
  document.getElementById('edit-tx-id').value = tx.id;
  document.getElementById('edit-tx-title').innerText = titleMap[tx.type] || 'Edit Transaksi';
  document.getElementById('edit-tx-time').value = tx.time || '12:00';

  const payWrap = document.getElementById('edit-tx-payment-wrap');
  const catWrap = document.getElementById('edit-tx-category-wrap');
  const saleFields = document.getElementById('edit-tx-sale-fields');
  const genFields = document.getElementById('edit-tx-general-fields');
  const stockNote = document.getElementById('edit-tx-stock-note');

  payWrap.classList.add('hidden');
  catWrap.classList.add('hidden');
  saleFields.classList.add('hidden');
  genFields.classList.add('hidden');
  stockNote.classList.add('hidden');

  if (tx.type === 'sale') {
    payWrap.classList.remove('hidden');
    saleFields.classList.remove('hidden');
    document.getElementById('edit-tx-payment').value = tx.paymentMethod === 'debt' ? 'debt' : 'cash';
    document.getElementById('edit-tx-customer').value = tx.customer || '';
    document.getElementById('edit-tx-sync-stock').checked = true;

    editTxItemsDraft = JSON.parse(JSON.stringify(
      (tx.items && tx.items.length > 0)
        ? tx.items
        : [{ name: 'Penjualan', qty: 1, price: Number(tx.totalAmount) || 0, cost: Number(tx.totalCost) || 0 }]
    ));
    renderEditTxItems();
  } else {
    genFields.classList.remove('hidden');
    document.getElementById('edit-tx-desc').value = tx.description || '';
    document.getElementById('edit-tx-amount').value = Number(tx.totalAmount) || 0;

    if (tx.type === 'expense_ops') {
      catWrap.classList.remove('hidden');
      const catEl = document.getElementById('edit-tx-category');
      const existingVal = tx.category || 'Lain-lain';
      if (!Array.from(catEl.options).some(o => o.value === existingVal)) {
        const opt = document.createElement('option');
        opt.value = existingVal;
        opt.textContent = existingVal;
        catEl.appendChild(opt);
      }
      catEl.value = existingVal;
    } else if (tx.type === 'expense_stock') {
      stockNote.classList.remove('hidden');
    }
  }

  modal.classList.remove('hidden');
}

function renderEditTxItems() {
  const container = document.getElementById('edit-tx-items-container');
  if (!container) return;

  if (editTxItemsDraft.length === 0) {
    container.innerHTML = `<div class="p-3 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl">Tidak ada item. Anda bisa menghapus transaksi ini di bawah.</div>`;
    recalcEditTxSaleTotals();
    return;
  }

  container.innerHTML = editTxItemsDraft.map((item, idx) => `
    <div class="p-2.5 border border-slate-200 rounded-xl bg-slate-50 space-y-2">
      <div class="flex items-center justify-between gap-2 min-w-0">
        <span class="font-bold text-slate-800 truncate">${item.name || 'Item'}</span>
        ${editTxItemsDraft.length > 1 ? `<button type="button" onclick="removeEditTxItem(${idx})" class="text-[10px] font-bold text-red-600 hover:bg-red-50 px-1.5 py-0.5 rounded shrink-0">Hapus</button>` : ''}
      </div>
      <div class="grid grid-cols-3 gap-2">
        <div>
          <label class="block text-[10px] text-slate-500">Qty</label>
          <input type="number" min="1" value="${Number(item.qty) || 1}" oninput="updateEditTxItem(${idx}, 'qty', this.value)" class="w-full border border-slate-200 bg-white rounded-lg px-2 py-1 text-xs font-bold">
        </div>
        <div>
          <label class="block text-[10px] text-slate-500">Harga Jual</label>
          <input type="number" min="0" value="${Number(item.price) || 0}" oninput="updateEditTxItem(${idx}, 'price', this.value)" class="w-full border border-slate-200 bg-white rounded-lg px-2 py-1 text-xs font-bold">
        </div>
        <div>
          <label class="block text-[10px] text-slate-500">Modal/HPP</label>
          <input type="number" min="0" value="${Number(item.cost) || 0}" oninput="updateEditTxItem(${idx}, 'cost', this.value)" class="w-full border border-slate-200 bg-white rounded-lg px-2 py-1 text-xs">
        </div>
      </div>
    </div>
  `).join('');

  recalcEditTxSaleTotals();
}

function updateEditTxItem(idx, field, val) {
  if (!editTxItemsDraft[idx]) return;
  const num = parseInt(val, 10);
  editTxItemsDraft[idx][field] = Number.isNaN(num) || num < 0 ? 0 : num;
  if (field === 'qty' && editTxItemsDraft[idx].qty < 1) editTxItemsDraft[idx].qty = 1;
  recalcEditTxSaleTotals();
}

function removeEditTxItem(idx) {
  editTxItemsDraft.splice(idx, 1);
  renderEditTxItems();
}

function recalcEditTxSaleTotals() {
  let totalAmount = 0;
  let totalCost = 0;
  editTxItemsDraft.forEach(item => {
    const qty = Number(item.qty) || 0;
    totalAmount += qty * (Number(item.price) || 0);
    totalCost += qty * (Number(item.cost) || 0);
  });
  const totalEl = document.getElementById('edit-tx-sale-total');
  const profitEl = document.getElementById('edit-tx-sale-profit');
  if (totalEl) totalEl.innerText = formatRupiah(totalAmount);
  if (profitEl) profitEl.innerText = `Laba kotor: ${formatRupiah(totalAmount - totalCost)}`;
}

function closeEditTxModal() {
  const modal = document.getElementById('modal-edit-tx');
  if (modal) modal.classList.add('hidden');
}

function saveEditedTransaction() {
  const txId = document.getElementById('edit-tx-id').value;
  const tx = (state.transactions || []).find(t => t.id === txId);
  if (!tx) {
    closeEditTxModal();
    return;
  }

  const newTime = document.getElementById('edit-tx-time').value.trim() || tx.time || '12:00';
  let didSyncCatalog = false;

  if (tx.type === 'sale') {
    if (editTxItemsDraft.length === 0) {
      alert('Minimal harus ada 1 barang. Kalau ingin membatalkan penjualan, klik "Hapus Transaksi Ini".');
      return;
    }
    const syncStock = document.getElementById('edit-tx-sync-stock').checked;
    if (syncStock) {
      // Kembalikan stok lama
      (tx.items || []).forEach(oldItem => {
        const prod = findProductForTxItem(oldItem);
        if (prod) prod.stock = Math.max(0, (Number(prod.stock) || 0) + (Number(oldItem.qty) || 0));
      });
      // Kurangi stok baru
      editTxItemsDraft.forEach(newItem => {
        const prod = findProductForTxItem(newItem);
        if (prod) prod.stock = Math.max(0, (Number(prod.stock) || 0) - (Number(newItem.qty) || 0));
      });
      didSyncCatalog = true;
    }

    let totalAmount = 0;
    let totalCost = 0;
    editTxItemsDraft.forEach(i => {
      const qty = Math.max(1, Number(i.qty) || 1);
      i.qty = qty;
      i.price = Math.max(0, Number(i.price) || 0);
      i.cost = Math.max(0, Number(i.cost) || 0);
      totalAmount += qty * i.price;
      totalCost += qty * i.cost;
    });

    tx.time = newTime;
    tx.customer = document.getElementById('edit-tx-customer').value.trim() || 'Pelanggan Umum';
    tx.paymentMethod = document.getElementById('edit-tx-payment').value === 'debt' ? 'debt' : 'cash';
    tx.status = tx.paymentMethod === 'cash' ? 'paid' : 'pending';
    tx.items = JSON.parse(JSON.stringify(editTxItemsDraft));
    tx.totalAmount = totalAmount;
    tx.totalCost = totalCost;
    tx.grossProfit = totalAmount - totalCost;
  } else {
    const newDesc = document.getElementById('edit-tx-desc').value.trim();
    const newAmount = parseInt(document.getElementById('edit-tx-amount').value, 10);
    if (!newDesc || Number.isNaN(newAmount) || newAmount < 0) {
      alert('Mohon isi keterangan dan nominal yang valid (0 atau lebih).');
      return;
    }
    tx.time = newTime;
    tx.description = newDesc;
    tx.totalAmount = newAmount;
    if (tx.type === 'expense_ops') {
      tx.category = document.getElementById('edit-tx-category').value || 'Lain-lain';
    }
  }

  closeEditTxModal();
  saveState(didSyncCatalog ? { syncCatalog: true } : undefined);
  renderAll();
  alert('Transaksi berhasil diperbarui!');
}

function deleteTransactionFromModal() {
  const txId = document.getElementById('edit-tx-id').value;
  const tx = (state.transactions || []).find(t => t.id === txId);
  if (!tx) return;

  const confirmMsg = tx.type === 'sale'
    ? `Yakin ingin menghapus transaksi penjualan "${tx.customer || 'Pelanggan'}" (${formatRupiah(tx.totalAmount)})?`
    : `Yakin ingin menghapus transaksi "${tx.description || tx.type}" (${formatRupiah(tx.totalAmount)})?`;

  if (!confirm(confirmMsg)) return;

  let didSyncCatalog = false;
  if (tx.type === 'sale' && document.getElementById('edit-tx-sync-stock').checked) {
    (tx.items || []).forEach(oldItem => {
      const prod = findProductForTxItem(oldItem);
      if (prod) prod.stock = Math.max(0, (Number(prod.stock) || 0) + (Number(oldItem.qty) || 0));
    });
    didSyncCatalog = true;
  }

  state.transactions = state.transactions.filter(t => t.id !== txId);
  closeEditTxModal();
  saveState(didSyncCatalog ? { syncCatalog: true } : undefined);
  renderAll();
  alert('Transaksi berhasil dihapus.');
}

// ==================== TAB 2: CATAT CEPAT (KASIR) ====================
function setCashierMode(mode) {
  document.getElementById('panel-cashier-sale').classList.add('hidden');
  document.getElementById('panel-cashier-ops').classList.add('hidden');
  document.getElementById('panel-cashier-personal').classList.add('hidden');

  document.getElementById('btn-mode-sale').className = 'flex-1 py-2.5 px-4 rounded-lg text-slate-600 hover:text-slate-900 transition-all flex items-center justify-center space-x-1.5';
  document.getElementById('btn-mode-ops').className = 'flex-1 py-2.5 px-4 rounded-lg text-slate-600 hover:text-slate-900 transition-all flex items-center justify-center space-x-1.5';
  document.getElementById('btn-mode-personal').className = 'flex-1 py-2.5 px-4 rounded-lg text-slate-600 hover:text-slate-900 transition-all flex items-center justify-center space-x-1.5';

  if (mode === 'sale') {
    document.getElementById('panel-cashier-sale').classList.remove('hidden');
    document.getElementById('btn-mode-sale').className = 'flex-1 py-2.5 px-4 rounded-lg bg-white shadow-sm text-emerald-700 font-bold transition-all flex items-center justify-center space-x-1.5';
  } else if (mode === 'ops') {
    document.getElementById('panel-cashier-ops').classList.remove('hidden');
    document.getElementById('btn-mode-ops').className = 'flex-1 py-2.5 px-4 rounded-lg bg-white shadow-sm text-slate-900 font-bold transition-all flex items-center justify-center space-x-1.5';
  } else if (mode === 'personal') {
    document.getElementById('panel-cashier-personal').classList.remove('hidden');
    document.getElementById('btn-mode-personal').className = 'flex-1 py-2.5 px-4 rounded-lg bg-white shadow-sm text-purple-700 font-bold transition-all flex items-center justify-center space-x-1.5';
    calculatePersonalDrawImpact();
  }
}

function renderCashierProducts() {
  const query = (document.getElementById('quick-product-search')?.value || '').toLowerCase();
  const grid = document.getElementById('quick-products-grid');
  if (!grid) return;

  const filtered = state.products.filter(p => p.name.toLowerCase().includes(query) || p.category.toLowerCase().includes(query));

  grid.innerHTML = filtered.map(p => {
    const isLow = p.stock <= p.minStock;
    return `
      <div onclick="addToCart('${p.id}')" class="p-3 rounded-xl border border-slate-200 hover:border-emerald-500 hover:shadow-md transition-all cursor-pointer bg-slate-50 hover:bg-emerald-50/30 flex flex-col justify-between select-none">
        <div>
          <div class="flex items-center justify-between gap-1.5 mb-1.5">
            <span class="text-[10px] font-semibold text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200 truncate">${p.category || 'Sembako'}</span>
            <span class="text-[10px] font-bold ${isLow ? 'text-amber-700 bg-amber-100' : 'text-slate-600 bg-slate-200/80'} px-2 py-0.5 rounded-full whitespace-nowrap shrink-0">Sisa ${p.stock}</span>
          </div>
          <h4 class="font-bold text-xs text-slate-900 leading-snug line-clamp-2 min-h-[2rem]">${p.name}</h4>
        </div>
        <div class="mt-2.5 pt-2 border-t border-slate-200/60 flex items-center justify-between gap-1.5">
          <span class="text-xs font-extrabold text-emerald-700 whitespace-nowrap">${formatRupiah(p.sellPrice)}</span>
          <span class="text-[10px] text-emerald-700 bg-emerald-100 font-bold px-2 py-0.5 rounded-md whitespace-nowrap shrink-0">+ Tambah</span>
        </div>
      </div>
    `;
  }).join('');
}

function filterQuickProducts() {
  renderCashierProducts();
}

function addToCart(productId) {
  const prod = state.products.find(p => p.id === productId);
  if (!prod) return;

  const existing = state.cart.find(c => c.productId === productId);
  if (existing) {
    existing.qty += 1;
  } else {
    state.cart.push({
      productId: prod.id,
      name: prod.name,
      price: prod.sellPrice,
      cost: prod.costPrice,
      unit: prod.unit,
      qty: 1
    });
  }
  renderCart();
}

function changeCartQty(productId, delta) {
  const item = state.cart.find(c => c.productId === productId);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) {
    state.cart = state.cart.filter(c => c.productId !== productId);
  }
  renderCart();
}

function clearCart() {
  state.cart = [];
  renderCart();
}

function renderCart() {
  const container = document.getElementById('cart-items-container');
  if (!container) return;

  if (state.cart.length === 0) {
    container.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Belum ada barang dipilih. Klik barang di sebelah kiri.</p>`;
    document.getElementById('cart-total-cost').innerText = 'Rp 0';
    document.getElementById('cart-gross-profit').innerText = 'Rp 0';
    document.getElementById('cart-total-amount').innerText = 'Rp 0';
    return;
  }

  let totalAmount = 0;
  let totalCost = 0;

  container.innerHTML = state.cart.map(c => {
    const subtotal = c.price * c.qty;
    const subcost = c.cost * c.qty;
    totalAmount += subtotal;
    totalCost += subcost;

    return `
      <div class="p-2 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between text-xs">
        <div class="flex-1 pr-2">
          <div class="font-bold text-slate-800 truncate">${c.name}</div>
          <div class="text-[10px] text-slate-500">${formatRupiah(c.price)} / ${c.unit}</div>
        </div>
        <div class="flex items-center space-x-1.5">
          <button onclick="changeCartQty('${c.productId}', -1)" class="w-6 h-6 rounded-md bg-white border border-slate-200 text-slate-700 font-bold hover:bg-slate-100 flex items-center justify-center">-</button>
          <span class="font-bold text-slate-900 w-5 text-center">${c.qty}</span>
          <button onclick="changeCartQty('${c.productId}', 1)" class="w-6 h-6 rounded-md bg-white border border-slate-200 text-slate-700 font-bold hover:bg-slate-100 flex items-center justify-center">+</button>
        </div>
        <div class="font-bold text-emerald-700 w-20 text-right">
          ${formatRupiah(subtotal)}
        </div>
      </div>
    `;
  }).join('');

  const grossProfit = totalAmount - totalCost;
  document.getElementById('cart-total-cost').innerText = formatRupiah(totalCost);
  document.getElementById('cart-gross-profit').innerText = formatRupiah(grossProfit);
  document.getElementById('cart-total-amount').innerText = formatRupiah(totalAmount);
}

function toggleDebtDueDate(isDebt) {
  const el = document.getElementById('cart-debt-due-wrapper');
  if (isDebt) {
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

function submitSaleTransaction() {
  if (state.cart.length === 0) {
    alert('Keranjang belanja masih kosong!');
    return;
  }

  const customerName = document.getElementById('cart-customer-name').value.trim() || 'Pembeli Langsung';
  const paymentMethod = document.querySelector('input[name="paymentMethod"]:checked')?.value || 'cash';
  const dueDate = document.getElementById('cart-due-date')?.value;

  let totalAmount = 0;
  let totalCost = 0;

  // Kurangi stok barang
  state.cart.forEach(c => {
    totalAmount += c.price * c.qty;
    totalCost += c.cost * c.qty;

    const prod = state.products.find(p => p.id === c.productId);
    if (prod) {
      prod.stock = Math.max(0, prod.stock - c.qty);
    }
  });

  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const newTrx = {
    id: 'trx-' + Date.now(),
    time: timeStr,
    type: 'sale',
    customer: customerName,
    items: JSON.parse(JSON.stringify(state.cart)),
    totalAmount,
    totalCost,
    grossProfit: totalAmount - totalCost,
    paymentMethod,
    status: paymentMethod === 'cash' ? 'paid' : 'pending'
  };

  state.transactions.push(newTrx);

  // Jika pembayaran Tempo/Bon, otomatis masukkan ke Buku Piutang
  if (paymentMethod === 'debt') {
    const existingCust = state.customers.find(c => c.name.toLowerCase() === customerName.toLowerCase());
    const itemsSummary = state.cart.map(c => `${c.name} (${c.qty})`).join(', ');

    if (existingCust) {
      existingCust.debtAmount += totalAmount;
      existingCust.dueDate = dueDate || existingCust.dueDate;
      existingCust.notes = existingCust.notes + ' + ' + itemsSummary;
    } else {
      state.customers.push({
        id: 'cust-' + Date.now(),
        name: customerName,
        phone: '0812000000',
        debtAmount: totalAmount,
        dueDate: dueDate || new Date(Date.now() + 86400000).toISOString().split('T')[0],
        notes: itemsSummary
      });
    }
  }

  state.cart = [];
  saveState({ syncCatalog: true });
  renderAll();

  alert(`Penjualan berhasil disimpan! Laba kotor transaksi ini: ${formatRupiah(newTrx.grossProfit)}`);
}

function submitOpsExpense() {
  const desc = document.getElementById('ops-description').value.trim();
  const cat = document.getElementById('ops-category').value;
  const amount = parseInt(document.getElementById('ops-amount').value, 10);

  if (!desc || !amount || amount <= 0) {
    alert('Mohon isi keterangan dan nominal pengeluaran yang benar!');
    return;
  }

  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  state.transactions.push({
    id: 'trx-' + Date.now(),
    time: timeStr,
    type: 'expense_ops',
    description: desc,
    category: cat,
    totalAmount: amount
  });

  document.getElementById('ops-description').value = '';
  document.getElementById('ops-amount').value = '';

  saveState();
  renderAll();
  alert(`Biaya operasional ${formatRupiah(amount)} berhasil dicatat.`);
}

function calculatePersonalDrawImpact() {
  const amount = parseInt(document.getElementById('personal-amount').value, 10) || 0;
  const metrics = computeMetrics();
  const advisor = document.getElementById('personal-draw-advisor');

  const afterDrawNet = metrics.netProfit - (metrics.totalPersonalDraw + amount);

  if (amount === 0) {
    advisor.innerHTML = `
      <div class="flex items-center space-x-1.5 font-bold text-slate-700">
        <span>💡</span>
        <span>Kondisi Hak Ambil Anda Saat Ini</span>
      </div>
      <p class="text-slate-600">
        Laba bersih riil toko hari ini: <strong>${formatRupiah(metrics.netProfit)}</strong>.<br>
        Uang pribadi yang sudah diambil sebelumnya: <strong>${formatRupiah(metrics.totalPersonalDraw)}</strong>.<br>
        Sisa laba dingin yang <strong>AMAN diambil: ${formatRupiah(metrics.safePersonalAllowance)}</strong>.
      </p>
    `;
    return;
  }

  if (afterDrawNet < 0) {
    const tergerus = Math.abs(afterDrawNet);
    advisor.className = 'p-4 rounded-xl bg-red-50 border border-red-200 text-xs space-y-1.5 text-red-950';
    advisor.innerHTML = `
      <div class="flex items-center space-x-1.5 font-bold text-red-900">
        <span>⚠️</span>
        <span>PERINGATAN: Modal Belanja Ulang Akan Tergerus Sebesar ${formatRupiah(tergerus)}!</span>
      </div>
      <p class="text-red-800 leading-relaxed">
        Jika Anda mengambil <strong>${formatRupiah(amount)}</strong>, total uang pribadi diambil menjadi ${formatRupiah(metrics.totalPersonalDraw + amount)}, melebihi laba bersih hari ini (${formatRupiah(metrics.netProfit)}).<br>
        Uang kas toko akan berkurang dan jatah modal belanja barang besok akan berkurang ${formatRupiah(tergerus)}.
      </p>
    `;
  } else {
    advisor.className = 'p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs space-y-1.5 text-emerald-950';
    advisor.innerHTML = `
      <div class="flex items-center space-x-1.5 font-bold text-emerald-900">
        <span>✅</span>
        <span>Aman! Masih Berada di Dalam Batas Laba Bersih</span>
      </div>
      <p class="text-emerald-800 leading-relaxed">
        Pengambilan <strong>${formatRupiah(amount)}</strong> aman dilakukan. Modal belanja ulang barang (${formatRupiah(metrics.lockedRestockFund)}) tetap utuh dan masih tersisa cadangan laba sebesar <strong>${formatRupiah(afterDrawNet)}</strong>.
      </p>
    `;
  }
}

function submitPersonalDraw() {
  const desc = document.getElementById('personal-description').value.trim() || 'Keperluan Rumah Tangga';
  const amount = parseInt(document.getElementById('personal-amount').value, 10);

  if (!amount || amount <= 0) {
    alert('Masukkan nominal uang yang diambil!');
    return;
  }

  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  state.transactions.push({
    id: 'trx-' + Date.now(),
    time: timeStr,
    type: 'personal_draw',
    description: desc,
    category: 'Uang Pribadi',
    totalAmount: amount
  });

  document.getElementById('personal-description').value = '';
  document.getElementById('personal-amount').value = '';

  saveState();
  renderAll();
  alert(`Pengambilan uang pribadi ${formatRupiah(amount)} berhasil dicatat.`);
}

// ==================== TAB 3: MANAJEMEN STOK ====================
function filterInventory(filter) {
  state.inventoryFilter = filter;
  ['all', 'critical', 'slow', 'safe', 'hidden'].forEach(f => {
    const btn = document.getElementById(`inv-filter-${f}`);
    if (!btn) return;
    if (f === filter) {
      btn.className = 'px-3 py-1 rounded-full bg-slate-800 text-white whitespace-nowrap';
    } else {
      btn.className = 'px-3 py-1 rounded-full bg-white text-slate-700 border border-slate-200 hover:bg-slate-100 whitespace-nowrap';
    }
  });
  renderInventory(computeMetrics());
}

function getPosProductEmoji(p) {
  const text = `${p.name || ''} ${p.category || ''}`.toLowerCase();
  if (p.isBundle || text.includes('paket')) return { emoji: '🎁', cls: 'bg-amber-50 border-amber-200/80' };
  if (text.includes('beras')) return { emoji: '🌾', cls: 'bg-emerald-50 border-emerald-200/80' };
  if (text.includes('minyak')) return { emoji: '🫗', cls: 'bg-yellow-50 border-amber-200/80' };
  if (text.includes('telur')) return { emoji: '🥚', cls: 'bg-orange-50 border-orange-200/80' };
  if (text.includes('mie') || text.includes('indomie')) return { emoji: '🍜', cls: 'bg-rose-50 border-rose-200/80' };
  if (text.includes('gula') || text.includes('tepung') || text.includes('terigu') || text.includes('garam') || text.includes('kecap') || text.includes('bumbu')) {
    return { emoji: '🧂', cls: 'bg-sky-50 border-sky-200/80' };
  }
  if (text.includes('kopi') || text.includes('teh') || text.includes('susu') || text.includes('minum') || text.includes('air') || text.includes('galon')) {
    return { emoji: '☕', cls: 'bg-amber-50/70 border-stone-200' };
  }
  if (text.includes('sabun') || text.includes('cuci') || text.includes('sunlight') || text.includes('deterjen') || text.includes('rumah')) {
    return { emoji: '🧴', cls: 'bg-cyan-50 border-cyan-200/80' };
  }
  return { emoji: '🛍️', cls: 'bg-slate-50 border-slate-200' };
}

function renderInventory(metrics) {
  if (!metrics) metrics = computeMetrics();
  document.getElementById('inv-total-asset-value').innerText = formatRupiah(metrics.totalInventoryAssetValue);
  document.getElementById('inv-critical-count').innerText = `${metrics.criticalItems.length} Produk`;
  document.getElementById('inv-slow-count').innerText = `${metrics.slowItems.length} Produk`;

  const hiddenCount = state.products.filter(p => !!p.isHidden).length;
  document.getElementById('count-all-prod').innerText = state.products.length;
  document.getElementById('count-crit-prod').innerText = metrics.criticalItems.length;
  document.getElementById('count-slow-prod').innerText = metrics.slowItems.length;
  document.getElementById('count-safe-prod').innerText = state.products.length - metrics.criticalItems.length - metrics.slowItems.length;
  const hiddenCountEl = document.getElementById('count-hidden-prod');
  if (hiddenCountEl) hiddenCountEl.innerText = hiddenCount;

  const tbody = document.getElementById('inventory-table-body');
  if (!tbody) return;

  const filtered = state.products.filter(p => {
    const isCrit = p.stock <= p.minStock || (p.dailySalesAvg > 0 && (p.stock / p.dailySalesAvg) <= 3);
    const isSlow = p.dailySalesAvg < 0.5 && p.stock >= p.minStock;

    if (state.inventoryFilter === 'hidden') return !!p.isHidden;
    if (state.inventoryFilter === 'critical') return isCrit;
    if (state.inventoryFilter === 'slow') return isSlow;
    if (state.inventoryFilter === 'safe') return !isCrit && !isSlow;
    return true;
  });

  tbody.innerHTML = filtered.map((p, idx) => {
    const daysRemaining = p.dailySalesAvg > 0 ? (p.stock / p.dailySalesAvg) : 999;
    const isCrit = p.stock <= p.minStock || daysRemaining <= 3;
    const isSlow = p.dailySalesAvg < 0.5 && p.stock >= p.minStock;

    let statusPill = '';
    if (isCrit) {
      statusPill = `<span class="inline-flex items-center whitespace-nowrap bg-amber-100 text-amber-900 border border-amber-300 font-bold px-2 py-0.5 rounded-full text-[10px]">⚠️ ~${Math.round(daysRemaining*10)/10} hr</span>`;
    } else if (isSlow) {
      statusPill = `<span class="inline-flex items-center whitespace-nowrap bg-slate-200 text-slate-700 font-bold px-2 py-0.5 rounded-full text-[10px]">🐢 Lambat</span>`;
    } else {
      statusPill = `<span class="inline-flex items-center whitespace-nowrap bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full text-[10px]">✅ ~${Math.round(daysRemaining)} hr</span>`;
    }

    const lockedCapital = p.stock * p.costPrice;
    const visual = getPosProductEmoji(p);
    const thumbHtml = (p.image && p.image.trim())
      ? `<img src="${p.image}" class="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0">`
      : `<div class="w-9 h-9 rounded-lg ${visual.cls} border flex items-center justify-center text-sm shrink-0 select-none">${visual.emoji}</div>`;

    // Pisahkan judul utama & rincian isi dalam kurung "(...)" agar lebih rapi dibaca
    let mainTitle = p.name || '';
    let subDetail = '';
    const parenIdx = mainTitle.indexOf('(');
    if (parenIdx > 0 && mainTitle.endsWith(')')) {
      subDetail = mainTitle.slice(parenIdx).trim();
      mainTitle = mainTitle.slice(0, parenIdx).trim();
    }

    const isHidden = !!p.isHidden;
    const isBundle = !!p.isBundle || String(p.category || '').toLowerCase() === 'paket hemat';
    const bundleRecipeText = (Array.isArray(p.bundleItems) && p.bundleItems.length > 0)
      ? 'Isi: ' + p.bundleItems.map(bi => {
          const cp = state.products.find(x => x.id === bi.productId);
          return cp ? `${bi.qty}× ${cp.name.split('(')[0].trim()}` : `${bi.qty}× (item)`;
        }).join(', ')
      : '';
    return `
      <tr class="${isHidden ? 'bg-slate-50/70 opacity-80' : ''} hover:bg-slate-50/80 transition-colors">
        <td class="py-2.5 px-2 text-center whitespace-nowrap">
          <span class="inline-flex items-center justify-center w-6 h-6 rounded-md bg-slate-100 text-slate-600 font-extrabold text-[11px]">${idx + 1}</span>
        </td>
        <td class="py-2.5 px-2.5 max-w-[260px]">
          <div class="flex items-start space-x-2.5">
            ${thumbHtml}
            <div class="min-w-0">
              <div class="flex items-center flex-wrap gap-1">
                <span class="font-extrabold text-slate-900 text-xs leading-snug">${mainTitle}</span>
                ${p.isBundle ? `<span class="px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 text-[9px] font-bold whitespace-nowrap">🎁 Paket</span>` : ''}
                ${isHidden ? `<span class="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[9px] font-bold whitespace-nowrap">Sembunyi</span>` : ''}
              </div>
              ${subDetail ? `<div class="text-[10px] text-slate-500 font-medium leading-snug mt-0.5">${subDetail}</div>` : ''}
              ${bundleRecipeText ? `<div class="text-[10px] text-purple-700 font-semibold leading-snug mt-0.5">${bundleRecipeText}</div>` : ''}
              <div class="text-[10px] text-slate-400 mt-0.5 whitespace-nowrap">Min ${p.minStock} • ~${p.dailySalesAvg}/hr</div>
            </div>
          </div>
        </td>
        <td class="py-2.5 px-2 whitespace-nowrap">
          <span class="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200/70 font-semibold text-[10px]">${p.category || 'Umum'}</span>
        </td>
        <td class="py-2.5 px-2 text-right text-slate-600 whitespace-nowrap font-semibold text-[11px]">${formatRupiah(p.costPrice)}</td>
        <td class="py-2.5 px-2 text-right font-extrabold text-emerald-800 whitespace-nowrap text-[11px]">${formatRupiah(p.sellPrice)}</td>
        <td class="py-2.5 px-2 text-center whitespace-nowrap font-extrabold text-xs ${isCrit ? 'text-amber-700' : 'text-slate-800'}">
          ${p.stock} <span class="text-[10px] font-normal text-slate-500">${p.unit}</span>
        </td>
        <td class="py-2.5 px-2 text-center whitespace-nowrap">${statusPill}</td>
        <td class="py-2.5 px-2 text-right font-bold text-slate-800 whitespace-nowrap text-[11px]">${formatRupiah(lockedCapital)}</td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            <button onclick="toggleProductHiddenPos('${p.id}')" title="${isHidden ? 'Tampilkan ke katalog pembeli' : 'Sembunyikan dari katalog pembeli'}" class="w-7 h-7 rounded-lg text-[11px] font-bold border inline-flex items-center justify-center transition-colors ${isHidden ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600' : 'bg-white hover:bg-slate-100 text-slate-600 border-slate-300'}">
              ${isHidden ? '👁️' : '🙈'}
            </button>
            <button onclick="${isBundle ? `openBundleModal('${p.id}')` : `openRestockModal('${p.id}')`}" title="${isBundle ? 'Rakit / bongkar paket dari stok satuan (tanpa potong kas lagi)' : 'Belanja barang / tambah stok'}" class="px-2 h-7 ${isBundle ? 'bg-purple-600 hover:bg-purple-700' : 'bg-amber-500 hover:bg-amber-600'} text-white rounded-lg text-[10px] font-extrabold shadow-sm inline-flex items-center transition-colors">
              ${isBundle ? '🎁 Rakit' : '+Stok'}
            </button>
            <button onclick="openEditProductModal('${p.id}')" title="Edit barang" class="px-2 h-7 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10px] font-bold border border-slate-300 inline-flex items-center transition-colors">
              ✏️ Edit
            </button>
            <button onclick="deleteProduct('${p.id}')" title="Hapus produk" class="w-7 h-7 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg text-[11px] font-bold border border-red-200 inline-flex items-center justify-center transition-colors">
              🗑️
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// ==================== HELPER INPUT DROPDOWN & CUSTOM ====================
function toggleCustomOption(selectEl, customInputId) {
  const customInput = document.getElementById(customInputId);
  if (!customInput) return;
  if (selectEl.value === '__custom__') {
    customInput.classList.remove('hidden');
    customInput.focus();
  } else {
    customInput.classList.add('hidden');
    customInput.value = '';
  }
}
window.toggleCustomOption = toggleCustomOption;

function populatePosCategoryDropdown(selectId, customInputId, selectedValue = '') {
  const selectEl = document.getElementById(selectId);
  const customInp = document.getElementById(customInputId);
  if (!selectEl) return;

  const seen = new Set();
  const cats = [];
  const addCat = (raw) => {
    const clean = String(raw || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cats.push(clean);
    }
  };

  if (Array.isArray(state.customCategories)) state.customCategories.forEach(addCat);
  (state.products || []).forEach(p => { if (p && p.category) addCat(p.category); });
  ['Paket Hemat', 'Beras & Minyak', 'Telur & Gula', 'Mie & Dapur', 'Minuman', 'Kebutuhan Rumah', 'Sembako'].forEach(addCat);
  if (selectedValue) addCat(selectedValue);

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  selectEl.innerHTML = cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('') +
    `<option value="__custom__">➕ Lainnya (Ketik Kategori Baru)...</option>`;

  const cleanSel = String(selectedValue || '').trim();
  const matched = cats.find(c => c.toLowerCase() === cleanSel.toLowerCase());
  selectEl.value = matched || cats[0] || 'Sembako';
  if (customInp) {
    customInp.classList.add('hidden');
    customInp.value = '';
  }
}

function openAddProductModal() {
  // Reset field
  const nameInput = document.getElementById('new-prod-name');
  if (nameInput) nameInput.value = '';
  const costInput = document.getElementById('new-prod-cost');
  if (costInput) costInput.value = '';
  const sellInput = document.getElementById('new-prod-sell');
  if (sellInput) sellInput.value = '';
  const stockInput = document.getElementById('new-prod-stock');
  if (stockInput) stockInput.value = '10';
  const minInput = document.getElementById('new-prod-min');
  if (minInput) minInput.value = '5';

  populatePosCategoryDropdown('new-prod-cat-select', 'new-prod-cat-custom', '');

  const unitSelect = document.getElementById('new-prod-unit-select');
  if (unitSelect) unitSelect.selectedIndex = 0;
  const unitCustom = document.getElementById('new-prod-unit-custom');
  if (unitCustom) {
    unitCustom.classList.add('hidden');
    unitCustom.value = '';
  }

  clearCatalogProductImage('new');
  const descInp = document.getElementById('new-prod-desc');
  if (descInp) descInp.value = '';
  const newHiddenEl = document.getElementById('new-prod-hidden');
  if (newHiddenEl) newHiddenEl.checked = false;
  const newDeductEl = document.getElementById('new-prod-deduct-cash');
  if (newDeductEl) newDeductEl.checked = true;

  document.getElementById('modal-add-product').classList.remove('hidden');
}

function closeAddProductModal() {
  document.getElementById('modal-add-product').classList.add('hidden');
}

function submitNewProduct() {
  const name = document.getElementById('new-prod-name').value.trim();
  
  // Baca Kategori (Dropdown atau Custom)
  const catSelect = document.getElementById('new-prod-cat-select');
  const catCustom = document.getElementById('new-prod-cat-custom');
  let cat = catSelect ? catSelect.value : 'Sembako';
  if (cat === '__custom__') {
    cat = (catCustom && catCustom.value.trim()) ? catCustom.value.trim() : 'Lainnya';
  }

  // Baca Satuan (Dropdown atau Custom)
  const unitSelect = document.getElementById('new-prod-unit-select');
  const unitCustom = document.getElementById('new-prod-unit-custom');
  let unit = unitSelect ? unitSelect.value : 'pcs';
  if (unit === '__custom__') {
    unit = (unitCustom && unitCustom.value.trim()) ? unitCustom.value.trim() : 'pcs';
  }

  const cost = parseInt(document.getElementById('new-prod-cost').value, 10);
  const sell = parseInt(document.getElementById('new-prod-sell').value, 10);
  const stock = parseInt(document.getElementById('new-prod-stock').value, 10) || 0;
  const minStock = parseInt(document.getElementById('new-prod-min').value, 10) || 5;

  if (!name || isNaN(cost) || isNaN(sell)) {
    alert('Mohon isi nama produk, harga beli, dan harga jual yang valid!');
    return;
  }

  const descEl = document.getElementById('new-prod-desc');
  const desc = descEl ? descEl.value.trim() : '';
  const isHidden = !!document.getElementById('new-prod-hidden')?.checked;
  const deductCash = document.getElementById('new-prod-deduct-cash')
    ? document.getElementById('new-prod-deduct-cash').checked
    : true;

  state.products.push({
    id: 'prod-' + Date.now(),
    name,
    category: cat,
    costPrice: cost,
    sellPrice: sell,
    stock,
    minStock,
    dailySalesAvg: 1,
    unit,
    isHidden,
    image: pendingNewProductImage || '',
    desc
  });

  let cashNote = '';
  if (deductCash && cost > 0 && stock > 0) {
    const totalCost = cost * stock;
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    state.transactions.push({
      id: 'trx-' + Date.now(),
      time: timeStr,
      type: 'expense_stock',
      description: `Stok Awal: ${name} (${stock} ${unit})`,
      category: 'Stok Barang',
      totalAmount: totalCost
    });
    cashNote = `\nKas/Modal otomatis berkurang ${formatRupiah(totalCost)} (masuk tab Belanja Barang).`;
  }

  closeAddProductModal();
  saveState({ syncCatalog: true });
  renderAll();
  alert(`✓ Produk "${name}" berhasil ditambahkan ke Kasir & otomatis dikirim ke Katalog Pembeli!${cashNote}`);
}

// ==================== FITUR EDIT & HAPUS PRODUK ====================
function openEditProductModal(productId) {
  const prod = state.products.find(p => p.id === productId);
  if (!prod) return;

  document.getElementById('edit-prod-id').value = prod.id;
  document.getElementById('edit-prod-name').value = prod.name;
  document.getElementById('edit-prod-cost').value = prod.costPrice;
  document.getElementById('edit-prod-sell').value = prod.sellPrice;
  document.getElementById('edit-prod-stock').value = prod.stock;
  document.getElementById('edit-prod-min').value = prod.minStock;

  // Atur pilihan Kategori (dinamis mengikuti kategori toko & katalog)
  populatePosCategoryDropdown('edit-prod-cat-select', 'edit-prod-cat-custom', prod.category || '');

  // Atur pilihan Satuan
  const unitSelect = document.getElementById('edit-prod-unit-select');
  const unitCustom = document.getElementById('edit-prod-unit-custom');
  let unitFound = false;
  if (unitSelect) {
    for (let i = 0; i < unitSelect.options.length; i++) {
      if (unitSelect.options[i].value === prod.unit) {
        unitSelect.selectedIndex = i;
        unitFound = true;
        break;
      }
    }
    if (!unitFound) {
      unitSelect.value = '__custom__';
      if (unitCustom) {
        unitCustom.classList.remove('hidden');
        unitCustom.value = prod.unit;
      }
    } else if (unitCustom) {
      unitCustom.classList.add('hidden');
      unitCustom.value = '';
    }
  }

  const editDescEl = document.getElementById('edit-prod-desc');
  if (editDescEl) editDescEl.value = prod.desc || '';
  const editHiddenEl = document.getElementById('edit-prod-hidden');
  if (editHiddenEl) editHiddenEl.checked = !!prod.isHidden;
  const editDeductEl = document.getElementById('edit-prod-deduct-cash');
  if (editDeductEl) editDeductEl.checked = false;
  const editFileEl = document.getElementById('edit-prod-img-file');
  if (editFileEl) editFileEl.value = '';
  const editUrlEl = document.getElementById('edit-prod-img-url');
  if (editUrlEl) editUrlEl.value = (prod.image && !prod.image.startsWith('data:')) ? prod.image : '';
  applyCatalogImagePreview('edit', prod.image || '');

  const modal = document.getElementById('modal-edit-product');
  if (modal) modal.classList.remove('hidden');
}

function closeEditProductModal() {
  const modal = document.getElementById('modal-edit-product');
  if (modal) modal.classList.add('hidden');
}

function submitEditProduct() {
  const id = document.getElementById('edit-prod-id').value;
  const prodIndex = state.products.findIndex(p => p.id === id);
  if (prodIndex === -1) return;

  const name = document.getElementById('edit-prod-name').value.trim();
  const cost = parseInt(document.getElementById('edit-prod-cost').value, 10);
  const sell = parseInt(document.getElementById('edit-prod-sell').value, 10);
  const stock = parseInt(document.getElementById('edit-prod-stock').value, 10);
  const minStock = parseInt(document.getElementById('edit-prod-min').value, 10) || 5;

  if (!name || isNaN(cost) || isNaN(sell) || isNaN(stock)) {
    alert('Mohon isi semua data produk dengan angka yang valid!');
    return;
  }

  // Baca Kategori
  const catSelect = document.getElementById('edit-prod-cat-select');
  const catCustom = document.getElementById('edit-prod-cat-custom');
  let cat = catSelect ? catSelect.value : state.products[prodIndex].category;
  if (cat === '__custom__') {
    cat = (catCustom && catCustom.value.trim()) ? catCustom.value.trim() : 'Lainnya';
  }

  // Baca Satuan
  const unitSelect = document.getElementById('edit-prod-unit-select');
  const unitCustom = document.getElementById('edit-prod-unit-custom');
  let unit = unitSelect ? unitSelect.value : state.products[prodIndex].unit;
  if (unit === '__custom__') {
    unit = (unitCustom && unitCustom.value.trim()) ? unitCustom.value.trim() : 'pcs';
  }

  const editDescEl = document.getElementById('edit-prod-desc');
  const desc = editDescEl ? editDescEl.value.trim() : (state.products[prodIndex].desc || '');
  const isHidden = !!document.getElementById('edit-prod-hidden')?.checked;
  const deductCash = !!document.getElementById('edit-prod-deduct-cash')?.checked;
  const oldStock = Number(state.products[prodIndex].stock) || 0;
  const stockDelta = stock - oldStock;

  state.products[prodIndex] = {
    ...state.products[prodIndex],
    name,
    category: cat,
    unit,
    costPrice: cost,
    sellPrice: sell,
    stock,
    minStock,
    isHidden,
    image: pendingEditProductImage || '',
    imageCleared: !pendingEditProductImage,
    desc
  };

  let cashNote = '';
  if (deductCash && stockDelta > 0 && cost > 0) {
    const totalCost = stockDelta * cost;
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    state.transactions.push({
      id: 'trx-' + Date.now(),
      time: timeStr,
      type: 'expense_stock',
      description: `Tambah Stok: ${name} (+${stockDelta} ${unit})`,
      category: 'Stok Barang',
      totalAmount: totalCost
    });
    cashNote = `\nKas/Modal otomatis berkurang ${formatRupiah(totalCost)} (masuk tab Belanja Barang).`;
  }

  closeEditProductModal();
  saveState({ syncCatalog: true });
  renderAll();
  alert(`✓ Perubahan produk "${name}" tersimpan & otomatis terupdate di Katalog Pembeli!${cashNote}`);
}

function syncInventoryValueToExpenseStock() {
  const totalAsset = (state.products || []).reduce((acc, p) => acc + ((Number(p.costPrice) || 0) * (Number(p.stock) || 0)), 0);
  const totalRecordedStock = (state.transactions || [])
    .filter(t => t.type === 'expense_stock')
    .reduce((acc, t) => acc + (Number(t.totalAmount) || 0), 0);
  const diff = totalAsset - totalRecordedStock;

  if (diff <= 0) {
    alert(
      `Semua nilai stok sudah tercatat di Belanja Barang.\n` +
      `• Modal tertahan di stok: ${formatRupiah(totalAsset)}\n` +
      `• Sudah tercatat di Belanja Barang: ${formatRupiah(totalRecordedStock)}`
    );
    return;
  }

  const ok = confirm(
    `Sinkronkan stok yang sudah dibelanjakan ke Modal Awal?\n\n` +
    `• Modal tertahan di stok sekarang: ${formatRupiah(totalAsset)}\n` +
    `• Sudah tercatat di Belanja Barang: ${formatRupiah(totalRecordedStock)}\n` +
    `• Selisih belum terpotong: ${formatRupiah(diff)}\n\n` +
    `Catat selisih ${formatRupiah(diff)} ke tab Belanja Barang agar otomatis mengurangi Sisa Kas di Laci?`
  );
  if (!ok) return;

  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  state.transactions.push({
    id: 'trx-' + Date.now(),
    time: timeStr,
    type: 'expense_stock',
    description: 'Sinkronisasi Stok Awal (Modal Tertahan di Toko)',
    category: 'Stok Barang',
    totalAmount: diff
  });
  saveState();
  renderAll();
  alert(`✓ Belanja barang ${formatRupiah(diff)} berhasil dicatat dan langsung memotong Sisa Kas di Laci!`);
}
window.syncInventoryValueToExpenseStock = syncInventoryValueToExpenseStock;

// ==================== FITUR RAKIT / BONGKAR PAKET (BUNDLING) ====================
let bundleDraftComponents = [];

function getNonBundleProducts(excludeId) {
  return (state.products || []).filter(p => !p.isBundle && p.id !== excludeId);
}

function openBundleModal(targetProductId) {
  const modal = document.getElementById('modal-bundle-builder');
  const selectEl = document.getElementById('bundle-target-select');
  if (!modal || !selectEl) return;

  const candidateBundles = (state.products || []).filter(p => p.isBundle || String(p.category || '').toLowerCase() === 'paket hemat');
  selectEl.innerHTML = `<option value="__new__">+ Buat Paket Baru</option>` +
    candidateBundles.map(p => `<option value="${p.id}">${p.name} (Stok: ${p.stock} ${p.unit || 'paket'})</option>`).join('');

  selectEl.value = (targetProductId && candidateBundles.some(p => p.id === targetProductId)) ? targetProductId : '__new__';
  document.getElementById('bundle-qty-input').value = 1;
  handleBundleTargetChange();
  modal.classList.remove('hidden');
}

function closeBundleModal() {
  const modal = document.getElementById('modal-bundle-builder');
  if (modal) modal.classList.add('hidden');
}

function handleBundleTargetChange() {
  const selectEl = document.getElementById('bundle-target-select');
  const targetId = selectEl ? selectEl.value : '__new__';
  const unbundleBtn = document.getElementById('bundle-unbundle-btn');
  const nameEl = document.getElementById('bundle-name-input');
  const sellEl = document.getElementById('bundle-sell-price');
  const catEl = document.getElementById('bundle-category');

  if (targetId === '__new__') {
    if (nameEl) { nameEl.value = ''; nameEl.disabled = false; }
    if (sellEl) sellEl.value = '';
    if (catEl) { catEl.value = 'Paket Hemat'; catEl.disabled = false; }
    if (unbundleBtn) unbundleBtn.classList.add('hidden');
    const available = getNonBundleProducts('');
    bundleDraftComponents = available.length > 0 ? [{ productId: available[0].id, qty: 1 }] : [];
  } else {
    const prod = state.products.find(p => p.id === targetId);
    if (!prod) return;
    if (nameEl) { nameEl.value = prod.name; nameEl.disabled = true; }
    if (sellEl) sellEl.value = prod.sellPrice || 0;
    if (catEl) { catEl.value = prod.category || 'Paket Hemat'; catEl.disabled = true; }
    if (unbundleBtn) {
      if (prod.isBundle && Array.isArray(prod.bundleItems) && prod.bundleItems.length > 0 && (Number(prod.stock) || 0) > 0) {
        unbundleBtn.classList.remove('hidden');
      } else {
        unbundleBtn.classList.add('hidden');
      }
    }
    if (Array.isArray(prod.bundleItems) && prod.bundleItems.length > 0) {
      bundleDraftComponents = JSON.parse(JSON.stringify(prod.bundleItems));
    } else {
      const available = getNonBundleProducts(prod.id);
      bundleDraftComponents = available.length > 0 ? [{ productId: available[0].id, qty: 1 }] : [];
    }
  }
  renderBundleComponents();
}

function addBundleComponentRow() {
  const selectEl = document.getElementById('bundle-target-select');
  const excludeId = selectEl && selectEl.value !== '__new__' ? selectEl.value : '';
  const available = getNonBundleProducts(excludeId);
  if (available.length === 0) {
    alert('Belum ada produk satuan yang bisa dimasukkan ke paket.');
    return;
  }
  const unused = available.find(p => !bundleDraftComponents.some(c => c.productId === p.id)) || available[0];
  bundleDraftComponents.push({ productId: unused.id, qty: 1 });
  renderBundleComponents();
}

function removeBundleComponentRow(idx) {
  bundleDraftComponents.splice(idx, 1);
  renderBundleComponents();
}

function updateBundleComponent(idx, field, val) {
  if (!bundleDraftComponents[idx]) return;
  if (field === 'productId') {
    bundleDraftComponents[idx].productId = val;
  } else {
    const q = parseInt(val, 10);
    bundleDraftComponents[idx].qty = Number.isNaN(q) || q < 1 ? 1 : q;
  }
  recalcBundleSummary();
}

function renderBundleComponents() {
  const container = document.getElementById('bundle-components-container');
  if (!container) return;
  const selectEl = document.getElementById('bundle-target-select');
  const excludeId = selectEl && selectEl.value !== '__new__' ? selectEl.value : '';
  const available = getNonBundleProducts(excludeId);

  if (available.length === 0) {
    container.innerHTML = `<div class="p-3 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl">Tambahkan dulu produk satuan (beras, minyak, gula dll) sebelum merakit paket.</div>`;
    recalcBundleSummary();
    return;
  }

  if (bundleDraftComponents.length === 0) {
    container.innerHTML = `<div class="p-3 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl">Belum ada barang dipilih. Klik "+ Tambah Barang".</div>`;
    recalcBundleSummary();
    return;
  }

  container.innerHTML = bundleDraftComponents.map((c, idx) => `
    <div class="flex items-center gap-2 min-w-0 p-2 bg-slate-50 border border-slate-200 rounded-xl">
      <select onchange="updateBundleComponent(${idx}, 'productId', this.value)" class="flex-1 min-w-0 border border-slate-200 bg-white rounded-lg px-2 py-1.5 text-[11px] font-semibold truncate">
        ${available.map(p => `<option value="${p.id}" ${p.id === c.productId ? 'selected' : ''}>${p.name} (Stok: ${p.stock} ${p.unit} • ${formatRupiah(p.costPrice)})</option>`).join('')}
      </select>
      <div class="w-16 shrink-0">
        <input type="number" min="1" value="${c.qty}" oninput="updateBundleComponent(${idx}, 'qty', this.value)" title="Jumlah per 1 paket" class="w-full border border-slate-200 bg-white rounded-lg px-2 py-1.5 text-[11px] font-bold text-center">
      </div>
      <button type="button" onclick="removeBundleComponentRow(${idx})" class="w-7 h-7 shrink-0 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 font-bold text-xs">×</button>
    </div>
  `).join('');

  recalcBundleSummary();
}

function recalcBundleSummary() {
  const buildQty = Math.max(1, parseInt(document.getElementById('bundle-qty-input')?.value, 10) || 1);
  const sellPrice = parseInt(document.getElementById('bundle-sell-price')?.value, 10) || 0;
  const unitCostEl = document.getElementById('bundle-unit-cost');
  const box = document.getElementById('bundle-summary-box');
  if (!box) return;

  let unitCost = 0;
  const warnings = [];
  const lines = [];

  bundleDraftComponents.forEach(c => {
    const prod = state.products.find(p => p.id === c.productId);
    if (!prod) return;
    const needed = (Number(c.qty) || 1) * buildQty;
    unitCost += (Number(prod.costPrice) || 0) * (Number(c.qty) || 1);
    const short = (Number(prod.stock) || 0) < needed;
    if (short) warnings.push(`${prod.name.split('(')[0].trim()} kurang (butuh ${needed}, sisa ${prod.stock})`);
    lines.push(`• ${prod.name.split('(')[0].trim()}: −${needed} ${prod.unit} (sisa nanti: ${Math.max(0, (Number(prod.stock) || 0) - needed)})`);
  });

  if (unitCostEl) unitCostEl.innerText = formatRupiah(unitCost);

  const totalMargin = sellPrice > 0 ? sellPrice - unitCost : 0;
  let html = '';
  if (lines.length === 0) {
    html = 'Pilih barang penyusun paket di atas.';
  } else {
    html += `<div><strong>Pengurangan stok untuk ${buildQty} paket:</strong></div>`;
    html += lines.join('<br>');
    if (sellPrice > 0) {
      html += `<div class="pt-1 mt-1 border-t border-purple-200/70">Estimasi untung per paket: <strong class="${totalMargin >= 0 ? 'text-emerald-700' : 'text-red-600'}">${formatRupiah(totalMargin)}</strong></div>`;
    }
    if (warnings.length > 0) {
      html += `<div class="pt-1 text-red-600 font-bold">⚠️ Stok tidak cukup: ${warnings.join('; ')}</div>`;
    }
    box.className = warnings.length > 0
      ? 'p-3 rounded-xl bg-red-50 border border-red-200 text-[11px] text-red-900 space-y-0.5'
      : 'p-3 rounded-xl bg-purple-50/70 border border-purple-200 text-[11px] text-purple-950 space-y-0.5';
  }
  box.innerHTML = html;
}

function submitBuildBundle() {
  const selectEl = document.getElementById('bundle-target-select');
  const targetId = selectEl ? selectEl.value : '__new__';
  const buildQty = parseInt(document.getElementById('bundle-qty-input')?.value, 10) || 0;
  const sellPrice = parseInt(document.getElementById('bundle-sell-price')?.value, 10) || 0;
  const name = (document.getElementById('bundle-name-input')?.value || '').trim();
  const category = (document.getElementById('bundle-category')?.value || 'Paket Hemat').trim() || 'Paket Hemat';

  if (buildQty < 1) { alert('Masukkan jumlah paket minimal 1.'); return; }
  if (bundleDraftComponents.length === 0) { alert('Pilih minimal 1 barang penyusun paket.'); return; }
  if (targetId === '__new__' && (!name || sellPrice <= 0)) {
    alert('Isi nama paket baru dan harga jual paket!');
    return;
  }

  // Validasi gabungan stok (kalau barang sama muncul 2 baris)
  const requiredMap = new Map();
  let unitCost = 0;
  for (const c of bundleDraftComponents) {
    const prod = state.products.find(p => p.id === c.productId);
    if (!prod) continue;
    const perPkg = Math.max(1, Number(c.qty) || 1);
    unitCost += (Number(prod.costPrice) || 0) * perPkg;
    requiredMap.set(prod.id, (requiredMap.get(prod.id) || 0) + perPkg * buildQty);
  }
  for (const [pid, reqQty] of requiredMap.entries()) {
    const prod = state.products.find(p => p.id === pid);
    if ((Number(prod.stock) || 0) < reqQty) {
      alert(`Stok "${prod.name}" tidak cukup! Butuh ${reqQty} ${prod.unit}, sisa ${prod.stock} ${prod.unit}.`);
      return;
    }
  }

  // Kurangi stok komponen (tanpa memotong kas lagi!)
  for (const [pid, reqQty] of requiredMap.entries()) {
    const prod = state.products.find(p => p.id === pid);
    if (prod) prod.stock = Math.max(0, (Number(prod.stock) || 0) - reqQty);
  }

  const normalizedItems = [];
  for (const [pid, reqQty] of requiredMap.entries()) {
    normalizedItems.push({ productId: pid, qty: Math.round(reqQty / buildQty) });
  }

  if (targetId === '__new__') {
    state.products.push({
      id: 'prod-pkg-' + Date.now(),
      name,
      category,
      unit: 'paket',
      costPrice: unitCost,
      sellPrice,
      stock: buildQty,
      minStock: 2,
      dailySalesAvg: 1,
      isHidden: false,
      isBundle: true,
      bundleItems: normalizedItems,
      image: '',
      desc: normalizedItems.map(bi => {
        const cp = state.products.find(x => x.id === bi.productId);
        return cp ? `${bi.qty} ${cp.unit} ${cp.name.split('(')[0].trim()}` : '';
      }).filter(Boolean).join(' + ')
    });
  } else {
    const prod = state.products.find(p => p.id === targetId);
    if (prod) {
      prod.stock = (Number(prod.stock) || 0) + buildQty;
      prod.costPrice = unitCost;
      if (sellPrice > 0) prod.sellPrice = sellPrice;
      prod.isBundle = true;
      prod.bundleItems = normalizedItems;
    }
  }

  closeBundleModal();
  saveState({ syncCatalog: true });
  renderAll();
  alert(`🎁 Berhasil merakit ${buildQty} paket! Stok barang satuan otomatis dikurangi & kas tidak terpotong dua kali.`);
}

function submitUnbundle() {
  const targetId = document.getElementById('bundle-target-select')?.value;
  if (!targetId || targetId === '__new__') return;
  const prod = state.products.find(p => p.id === targetId);
  if (!prod || !Array.isArray(prod.bundleItems) || prod.bundleItems.length === 0) return;
  const qty = parseInt(document.getElementById('bundle-qty-input')?.value, 10) || 1;
  if (qty < 1 || qty > (Number(prod.stock) || 0)) {
    alert(`Jumlah bongkar maksimal ${prod.stock} paket.`);
    return;
  }
  if (!confirm(`Bongkar ${qty} "${prod.name}" dan kembalikan isinya ke stok barang satuan?`)) return;

  prod.stock -= qty;
  prod.bundleItems.forEach(bi => {
    const comp = state.products.find(x => x.id === bi.productId);
    if (comp) comp.stock = (Number(comp.stock) || 0) + (Number(bi.qty) || 1) * qty;
  });

  closeBundleModal();
  saveState({ syncCatalog: true });
  renderAll();
  alert(`↩️ ${qty} paket berhasil dibongkar & dikembalikan ke stok barang satuan!`);
}

window.openBundleModal = openBundleModal;
window.closeBundleModal = closeBundleModal;
window.handleBundleTargetChange = handleBundleTargetChange;
window.addBundleComponentRow = addBundleComponentRow;
window.removeBundleComponentRow = removeBundleComponentRow;
window.updateBundleComponent = updateBundleComponent;
window.recalcBundleSummary = recalcBundleSummary;
window.submitBuildBundle = submitBuildBundle;
window.submitUnbundle = submitUnbundle;

function toggleProductHiddenPos(productId) {
  const prod = state.products.find(p => p.id === productId);
  if (!prod) return;
  prod.isHidden = !prod.isHidden;
  saveState({ syncCatalog: true });
  renderAll();
}
window.toggleProductHiddenPos = toggleProductHiddenPos;

// ==================== TEMPLATE, EXPORT & IMPORT EXCEL PRODUK ====================
function parseExcelRupiah(val) {
  if (typeof val === 'number' && !isNaN(val)) return Math.round(val);
  const digits = String(val || '').replace(/[^0-9-]/g, '');
  const n = parseInt(digits, 10);
  return isNaN(n) ? NaN : n;
}

function downloadProductExcelTemplate() {
  if (typeof XLSX === 'undefined') {
    alert('Pustaka Excel belum termuat. Pastikan koneksi internet aktif lalu refresh halaman.');
    return;
  }

  const headers = [
    'Nama Produk',
    'Kategori',
    'Satuan',
    'Harga Modal',
    'Harga Jual',
    'Stok',
    'Stok Minimal',
    'Deskripsi',
    'Sembunyikan'
  ];

  const sampleRows = [
    ['Beras SPHP 5 Kg', 'Beras & Minyak', 'karung', 58000, 62500, 20, 5, '', 'TIDAK'],
    ['Minyakita Pouch 1 Liter', 'Beras & Minyak', 'pouch', 15000, 16500, 24, 6, '', 'TIDAK'],
    ['Rencana Produk Baru (Contoh)', 'Mie & Dapur', 'dus', 110000, 118000, 0, 2, 'Opsional (boleh dikosongkan)', 'YA']
  ];

  const guideRows = [
    ['PANDUAN PENGISIAN TEMPLATE PRODUK TEMANUSAHA'],
    [''],
    ['Kolom', 'Keterangan', 'Contoh'],
    ['Nama Produk', 'WAJIB. Jika nama sama persis dengan barang yang sudah ada, data barang tersebut akan diperbarui otomatis.', 'Beras Pulen 5 Kg'],
    ['Kategori', 'Contoh: Paket Hemat, Beras & Minyak, Telur & Gula, Mie & Dapur, Minuman, Kebutuhan Rumah', 'Beras & Minyak'],
    ['Satuan', 'Contoh: pcs, kg, bungkus, botol, karung, dus, pouch, renceng, paket, kaleng', 'karung'],
    ['Harga Modal', 'WAJIB. Angka harga beli/modal asli (rahasia, tidak tampil ke pembeli).', 58000],
    ['Harga Jual', 'WAJIB. Angka harga jual yang tampil ke pembeli di TokoKilat.', 62500],
    ['Stok', 'Jumlah stok saat ini (isi 0 jika belum ada stok fisik).', 20],
    ['Stok Minimal', 'Batas peringatan stok kritis (kosong = otomatis 5).', 5],
    ['Deskripsi', 'OPSIONAL. Boleh dikosongkan saja jika tidak diperlukan.', ''],
    ['Sembunyikan', 'Isi YA untuk menyembunyikan dari pembeli (stok tetap tersimpan). Kosong/TIDAK = langsung tampil.', 'TIDAK'],
    [''],
    ['TIP: Hapus 3 baris contoh di sheet "Input Produk" sebelum mengupload data asli Anda, lalu klik "Import Excel" di TemanUsaha.']
  ];

  const wb = XLSX.utils.book_new();
  const wsInput = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  wsInput['!cols'] = [
    { wch: 30 }, { wch: 18 }, { wch: 12 }, { wch: 14 },
    { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 32 }, { wch: 13 }
  ];
  XLSX.utils.book_append_sheet(wb, wsInput, 'Input Produk');

  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 18 }, { wch: 68 }, { wch: 22 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Panduan');

  XLSX.writeFile(wb, 'Template-Produk-TemanUsaha.xlsx');
}

function exportCurrentProductsToExcel() {
  if (typeof XLSX === 'undefined') {
    alert('Pustaka Excel belum termuat. Pastikan koneksi internet aktif lalu refresh halaman.');
    return;
  }
  const products = state.products || [];
  if (products.length === 0) {
    alert('Belum ada data barang untuk di-export.');
    return;
  }

  const headers = [
    'Nama Produk',
    'Kategori',
    'Satuan',
    'Harga Modal',
    'Harga Jual',
    'Stok',
    'Stok Minimal',
    'Deskripsi',
    'Sembunyikan'
  ];

  const rows = products.map(p => [
    p.name || '',
    p.category || 'Sembako',
    p.unit || 'pcs',
    Number(p.costPrice) || 0,
    Number(p.sellPrice) || 0,
    Math.max(0, Number(p.stock) || 0),
    Number(p.minStock) || 5,
    p.desc || '',
    p.isHidden ? 'YA' : 'TIDAK'
  ]);

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws['!cols'] = [
    { wch: 36 }, { wch: 18 }, { wch: 12 }, { wch: 14 },
    { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 40 }, { wch: 13 }
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Input Produk');

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Stok-Produk-TemanUsaha-${dateTag}.xlsx`);
}

function triggerProductExcelImport() {
  if (typeof XLSX === 'undefined') {
    alert('Pustaka Excel belum termuat. Pastikan koneksi internet aktif lalu refresh halaman.');
    return;
  }
  const inp = document.getElementById('excel-import-input');
  if (inp) {
    inp.value = '';
    inp.click();
  }
}

function handleProductExcelImport(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(evt) {
    try {
      const data = new Uint8Array(evt.target.result);
      const wb = XLSX.read(data, { type: 'array' });
      const sheetName = wb.SheetNames.includes('Input Produk') ? 'Input Produk' : wb.SheetNames[0];
      const ws = wb.Sheets[sheetName];
      const rawRows = XLSX.utils.sheet_to_json(ws, { defval: '' });

      if (!rawRows || rawRows.length === 0) {
        alert('File Excel kosong atau format kolom tidak sesuai. Gunakan tombol "Template Excel" sebagai acuan.');
        return;
      }

      const pickVal = (obj, candidates) => {
        const keys = Object.keys(obj);
        for (const cand of candidates) {
          const k = keys.find(key => key.trim().toLowerCase() === cand);
          if (k !== undefined) return obj[k];
        }
        return '';
      };

      const parsedItems = [];
      let skipped = 0;

      rawRows.forEach(row => {
        const name = String(pickVal(row, ['nama produk', 'nama barang', 'nama', 'produk']) || '').trim();
        if (!name) return;

        const cost = parseExcelRupiah(pickVal(row, ['harga modal', 'harga beli', 'modal', 'hpp']));
        const sell = parseExcelRupiah(pickVal(row, ['harga jual', 'harga', 'jual']));

        if (isNaN(cost) || isNaN(sell) || sell <= 0) {
          skipped++;
          return;
        }

        const category = String(pickVal(row, ['kategori', 'kategori etalase']) || '').trim() || 'Sembako';
        const unit = String(pickVal(row, ['satuan', 'unit']) || '').trim() || 'pcs';
        const stockRaw = parseExcelRupiah(pickVal(row, ['stok', 'jumlah stok', 'qty']));
        const stock = isNaN(stockRaw) ? 0 : Math.max(0, stockRaw);
        const minRaw = parseExcelRupiah(pickVal(row, ['stok minimal', 'minimal stok', 'min stok', 'batas minimal']));
        const minStock = (isNaN(minRaw) || minRaw < 0) ? 5 : minRaw;
        const desc = String(pickVal(row, ['deskripsi', 'keterangan', 'catatan']) || '').trim();
        const hideRaw = String(pickVal(row, ['sembunyikan', 'hide', 'arsip', 'draft']) || '').trim().toLowerCase();
        const isHidden = ['ya', 'yes', 'true', '1', 'sembunyi', 'hidden'].includes(hideRaw);

        parsedItems.push({ name, category, unit, costPrice: Math.max(0, cost), sellPrice: sell, stock, minStock, desc, isHidden });
      });

      if (parsedItems.length === 0) {
        alert('Tidak ada baris produk valid yang terbaca.\nPastikan kolom "Nama Produk", "Harga Modal", dan "Harga Jual" sudah diisi angka yang benar.');
        return;
      }

      const existingMap = new Map();
      (state.products || []).forEach((p, i) => {
        if (p && p.name) existingMap.set(String(p.name).trim().toLowerCase(), i);
      });

      let newCount = 0;
      let updateCount = 0;
      let addedStockValue = 0;
      parsedItems.forEach(item => {
        if (existingMap.has(item.name.toLowerCase())) {
          updateCount++;
          const old = state.products[existingMap.get(item.name.toLowerCase())];
          const delta = (Number(item.stock) || 0) - (Number(old.stock) || 0);
          if (delta > 0 && item.costPrice > 0) addedStockValue += delta * item.costPrice;
        } else {
          newCount++;
          if (item.stock > 0 && item.costPrice > 0) addedStockValue += item.stock * item.costPrice;
        }
      });

      const skipNote = skipped > 0 ? `\n(${skipped} baris dilewati karena harga kosong/tidak valid)` : '';
      const confirmed = confirm(
        `Siap import ${parsedItems.length} produk dari Excel:\n` +
        `• Produk baru ditambahkan: ${newCount}\n` +
        `• Produk lama diperbarui: ${updateCount}${skipNote}\n\n` +
        `Foto & pengaturan diskon/grosir produk lama tetap dipertahankan.\nLanjutkan import & sinkron ke Katalog Pembeli?`
      );
      if (!confirmed) return;

      let recordExpense = false;
      if (addedStockValue > 0) {
        recordExpense = confirm(
          `Catat juga total nilai stok yang masuk (${formatRupiah(addedStockValue)}) ke tab Belanja Barang agar otomatis mengurangi Modal / Kas di Laci?`
        );
      }

      const catSet = new Set((state.customCategories || []).map(c => c.toLowerCase()));
      if (!Array.isArray(state.customCategories)) state.customCategories = [];

      parsedItems.forEach((item, idx) => {
        if (item.category && !catSet.has(item.category.toLowerCase())) {
          state.customCategories.push(item.category);
          catSet.add(item.category.toLowerCase());
        }

        const key = item.name.toLowerCase();
        if (existingMap.has(key)) {
          const pos = existingMap.get(key);
          const old = state.products[pos];
          state.products[pos] = {
            ...old,
            name: item.name,
            category: item.category,
            unit: item.unit,
            costPrice: item.costPrice,
            sellPrice: item.sellPrice,
            stock: item.stock,
            minStock: item.minStock,
            desc: item.desc || old.desc || '',
            isHidden: item.isHidden
          };
        } else {
          state.products.push({
            id: 'prod-xls-' + Date.now() + '-' + idx,
            name: item.name,
            category: item.category,
            unit: item.unit,
            costPrice: item.costPrice,
            sellPrice: item.sellPrice,
            stock: item.stock,
            minStock: item.minStock,
            dailySalesAvg: 1,
            isHidden: item.isHidden,
            image: '',
            desc: item.desc
          });
          existingMap.set(key, state.products.length - 1);
        }
      });

      let cashNote = '';
      if (recordExpense && addedStockValue > 0) {
        const now = new Date();
        const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        state.transactions.push({
          id: 'trx-' + Date.now(),
          time: timeStr,
          type: 'expense_stock',
          description: `Import Excel (${newCount} baru, ${updateCount} update)`,
          category: 'Stok Barang',
          totalAmount: addedStockValue
        });
        cashNote = `\nKas/Modal berkurang ${formatRupiah(addedStockValue)} (tab Belanja Barang).`;
      }

      saveState({ syncCatalog: true });
      renderAll();
      alert(`✅ Import Excel selesai! ${newCount} produk baru & ${updateCount} produk diperbarui, dan otomatis disinkronkan ke Katalog Pembeli.${cashNote}`);
    } catch (err) {
      alert('Gagal membaca file Excel: ' + err.message);
    } finally {
      if (event.target) event.target.value = '';
    }
  };
  reader.readAsArrayBuffer(file);
}

window.downloadProductExcelTemplate = downloadProductExcelTemplate;
window.exportCurrentProductsToExcel = exportCurrentProductsToExcel;
window.triggerProductExcelImport = triggerProductExcelImport;
window.handleProductExcelImport = handleProductExcelImport;

function deleteProduct(productId) {
  const prod = state.products.find(p => p.id === productId);
  if (!prod) return;

  if (confirm(`Apakah Anda yakin ingin menghapus produk "${prod.name}" dari daftar stok & katalog pembeli?`)) {
    state.products = state.products.filter(p => p.id !== productId);
    saveState({ syncCatalog: true });
    renderAll();
    alert(`Produk "${prod.name}" telah dihapus dari Kasir & Katalog Pembeli.`);
  }
}
window.openEditProductModal = openEditProductModal;
window.closeEditProductModal = closeEditProductModal;
window.submitEditProduct = submitEditProduct;
window.deleteProduct = deleteProduct;

function openRestockModal(productId) {
  state.activeRestockProductId = productId;
  const prod = state.products.find(p => p.id === productId);
  if (!prod) return;

  document.getElementById('restock-prod-name').innerText = `${prod.name} (Stok sekarang: ${prod.stock} ${prod.unit})`;
  document.getElementById('restock-qty').value = Math.max(prod.minStock * 2 - prod.stock, 5);
  document.getElementById('restock-unit-cost').value = prod.costPrice;
  updateRestockTotal();

  document.getElementById('modal-restock').classList.remove('hidden');
}

function closeRestockModal() {
  document.getElementById('modal-restock').classList.add('hidden');
}

function updateRestockTotal() {
  const qty = parseInt(document.getElementById('restock-qty').value, 10) || 0;
  const cost = parseInt(document.getElementById('restock-unit-cost').value, 10) || 0;
  document.getElementById('restock-total-cost').innerText = formatRupiah(qty * cost);
}

function submitRestock() {
  const prod = state.products.find(p => p.id === state.activeRestockProductId);
  if (!prod) return;

  const qty = parseInt(document.getElementById('restock-qty').value, 10) || 0;
  const unitCost = parseInt(document.getElementById('restock-unit-cost').value, 10) || 0;

  if (qty <= 0 || unitCost <= 0) {
    alert('Masukkan jumlah dan harga beli yang valid!');
    return;
  }

  const totalCost = qty * unitCost;

  // Tambah stok & update harga modal jika berubah
  prod.stock += qty;
  prod.costPrice = unitCost;

  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  // Catat transaksi belanja barang
  state.transactions.push({
    id: 'trx-' + Date.now(),
    time: timeStr,
    type: 'expense_stock',
    description: `Belanja ${prod.name} (${qty} ${prod.unit})`,
    category: 'Stok Barang',
    totalAmount: totalCost
  });

  closeRestockModal();
  saveState({ syncCatalog: true });
  renderAll();
  alert(`Stok ${prod.name} bertambah ${qty} ${prod.unit}. Kas keluar belanja barang ${formatRupiah(totalCost)} dicatat.`);
}

// ==================== TAB 4: BUKU PIUTANG ====================
function renderDebts(metrics) {
  document.getElementById('debt-total-receivable').innerText = formatRupiah(metrics.totalReceivable);
  document.getElementById('debt-urgent-count').innerText = `${metrics.urgentDebts.length} Tagihan`;

  const tbody = document.getElementById('debt-table-body');
  if (!tbody) return;

  const todayStr = new Date().toISOString().split('T')[0];

  tbody.innerHTML = state.customers.map(c => {
    const isDueToday = c.dueDate === todayStr;
    const isOverdue = c.dueDate < todayStr;
    const diffDays = Math.ceil((new Date(c.dueDate) - new Date(todayStr)) / (1000 * 60 * 60 * 24));

    let statusBadge = '';
    if (c.debtAmount === 0) {
      statusBadge = `<span class="bg-slate-100 text-slate-500 font-bold px-2 py-0.5 rounded-full text-[10px]">Lunas</span>`;
    } else if (isOverdue) {
      statusBadge = `<span class="bg-red-100 text-red-800 font-bold px-2 py-0.5 rounded-full text-[10px]">Lewat Jatuh Tempo</span>`;
    } else if (isDueToday) {
      statusBadge = `<span class="bg-amber-100 text-amber-900 font-bold px-2 py-0.5 rounded-full text-[10px]">Jatuh Tempo HARI INI</span>`;
    } else {
      statusBadge = `<span class="bg-blue-100 text-blue-800 font-bold px-2 py-0.5 rounded-full text-[10px]">Jatuh Tempo ${diffDays} Hari</span>`;
    }

    return `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-3 px-4 font-bold text-slate-900">${c.name}</td>
        <td class="py-3 px-4 text-slate-600 font-mono">${c.phone}</td>
        <td class="py-3 px-4 text-slate-700 max-w-xs truncate">${c.notes || '-'}</td>
        <td class="py-3 px-4 text-right font-extrabold text-sm ${c.debtAmount > 0 ? 'text-red-600' : 'text-slate-400'}">
          ${formatRupiah(c.debtAmount)}
        </td>
        <td class="py-3 px-4 text-center text-slate-600">${c.dueDate}</td>
        <td class="py-3 px-4 text-center">${statusBadge}</td>
        <td class="py-3 px-4 text-center space-x-1.5 whitespace-nowrap">
          ${c.debtAmount > 0 ? `
            <button onclick="openWaModal('${c.id}')" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold shadow-sm">
              💬 Ingatkan via WA
            </button>
            <button onclick="openEditDebtModal('${c.id}')" class="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-bold">
              ✏️ Edit
            </button>
            <button onclick="settleDebt('${c.id}')" class="px-2.5 py-1 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-[11px] font-bold">
              Bayar Lunas
            </button>
          ` : `
            <span class="text-xs text-slate-400 font-medium mr-1">Lunas</span>
            <button onclick="openEditDebtModal('${c.id}')" class="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-bold">
              ✏️ Edit
            </button>
          `}
        </td>
      </tr>
    `;
  }).join('');
}

function openAddDebtModal() {
  const editIdEl = document.getElementById('debt-edit-id');
  if (editIdEl) editIdEl.value = '';
  document.getElementById('new-debt-name').value = '';
  document.getElementById('new-debt-phone').value = '';
  document.getElementById('new-debt-amount').value = '';
  document.getElementById('new-debt-notes').value = '';
  document.getElementById('new-debt-due').value = '';

  const titleEl = document.getElementById('debt-modal-title');
  if (titleEl) titleEl.innerText = 'Catat Bon Pelanggan Baru';
  const submitBtn = document.getElementById('debt-submit-btn');
  if (submitBtn) {
    submitBtn.innerText = 'Simpan Catatan Piutang';
    submitBtn.className = 'w-full py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl text-xs shadow-md';
  }
  const deleteBtn = document.getElementById('debt-delete-btn');
  if (deleteBtn) deleteBtn.classList.add('hidden');

  document.getElementById('modal-add-debt').classList.remove('hidden');
}

function openEditDebtModal(customerId) {
  const cust = state.customers.find(c => c.id === customerId);
  if (!cust) return;

  const editIdEl = document.getElementById('debt-edit-id');
  if (editIdEl) editIdEl.value = cust.id;
  document.getElementById('new-debt-name').value = cust.name || '';
  document.getElementById('new-debt-phone').value = cust.phone || '';
  document.getElementById('new-debt-amount').value = cust.debtAmount ?? 0;
  document.getElementById('new-debt-notes').value = cust.notes || '';
  document.getElementById('new-debt-due').value = cust.dueDate || '';

  const titleEl = document.getElementById('debt-modal-title');
  if (titleEl) titleEl.innerText = 'Edit Catatan Bon / Piutang';
  const submitBtn = document.getElementById('debt-submit-btn');
  if (submitBtn) {
    submitBtn.innerText = 'Simpan Perubahan';
    submitBtn.className = 'w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-md';
  }
  const deleteBtn = document.getElementById('debt-delete-btn');
  if (deleteBtn) deleteBtn.classList.remove('hidden');

  document.getElementById('modal-add-debt').classList.remove('hidden');
}

function closeAddDebtModal() {
  document.getElementById('modal-add-debt').classList.add('hidden');
}

function submitNewDebt() {
  const editIdEl = document.getElementById('debt-edit-id');
  const editId = editIdEl ? editIdEl.value.trim() : '';
  const name = document.getElementById('new-debt-name').value.trim();
  const phone = document.getElementById('new-debt-phone').value.trim() || '0812000000';
  const rawAmount = document.getElementById('new-debt-amount').value;
  const amount = parseInt(rawAmount, 10);
  const notes = document.getElementById('new-debt-notes').value.trim();
  const dueDate = document.getElementById('new-debt-due').value;

  if (!name || Number.isNaN(amount) || amount < 0 || (!editId && amount <= 0) || !dueDate) {
    alert(editId
      ? 'Mohon isi nama pelanggan, nominal utang (0 atau lebih), dan tanggal jatuh tempo!'
      : 'Mohon isi nama pelanggan, nominal utang, dan tanggal jatuh tempo!');
    return;
  }

  if (editId) {
    const cust = state.customers.find(c => c.id === editId);
    if (!cust) {
      alert('Data bon tidak ditemukan.');
      closeAddDebtModal();
      return;
    }
    cust.name = name;
    cust.phone = phone;
    cust.debtAmount = amount;
    cust.notes = notes;
    cust.dueDate = dueDate;

    closeAddDebtModal();
    saveState();
    renderAll();
    alert(`Catatan bon ${name} berhasil diperbarui (${formatRupiah(amount)}).`);
    return;
  }

  state.customers.push({
    id: 'cust-' + Date.now(),
    name,
    phone,
    debtAmount: amount,
    notes,
    dueDate
  });

  closeAddDebtModal();
  saveState();
  renderAll();
  alert(`Catatan piutang ${name} sebesar ${formatRupiah(amount)} berhasil disimpan.`);
}

function deleteDebtFromModal() {
  const editIdEl = document.getElementById('debt-edit-id');
  const editId = editIdEl ? editIdEl.value.trim() : '';
  if (!editId) return;

  const cust = state.customers.find(c => c.id === editId);
  if (!cust) return;

  if (confirm(`Yakin ingin menghapus catatan bon "${cust.name}" (${formatRupiah(cust.debtAmount)})?`)) {
    state.customers = state.customers.filter(c => c.id !== editId);
    closeAddDebtModal();
    saveState();
    renderAll();
    alert(`Catatan bon "${cust.name}" berhasil dihapus.`);
  }
}

function settleDebt(customerId) {
  const cust = state.customers.find(c => c.id === customerId);
  if (!cust) return;

  if (confirm(`Pelanggan ${cust.name} membayar lunas piutang ${formatRupiah(cust.debtAmount)}? Uang akan langsung masuk ke kas toko.`)) {
    const amount = cust.debtAmount;
    cust.debtAmount = 0;

    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    state.transactions.push({
      id: 'trx-' + Date.now(),
      time: timeStr,
      type: 'sale',
      customer: cust.name,
      items: [{ name: `Pelunasan Bon: ${cust.notes || 'Utang tempo'}`, qty: 1, price: amount, cost: 0 }],
      totalAmount: amount,
      totalCost: 0,
      grossProfit: amount,
      paymentMethod: 'cash',
      status: 'paid'
    });

    saveState();
    renderAll();
    alert(`Pembayaran ${formatRupiah(amount)} berhasil diterima dan masuk ke kas toko!`);
  }
}

function openWaModal(customerId) {
  const cust = state.customers.find(c => c.id === customerId);
  if (!cust) return;

  state.selectedCustomerForWa = cust;
  const greeting = cust.name.startsWith('Bu') ? 'Bu' : cust.name.startsWith('Pak') ? 'Pak' : 'Kak';
  const todayStr = new Date().toISOString().split('T')[0];
  const isOverdue = cust.dueDate < todayStr;
  const isToday = cust.dueDate === todayStr;

  let message = '';
  if (isOverdue) {
    message = `Halo ${cust.name}, semoga kabar ${greeting} dan keluarga sehat selalu ya 🙏\n\nMohon maaf sebelumnya ${greeting}, sekadar menginformasikan catatan belanja kemarin sebesar *${formatRupiah(cust.debtAmount)}* (${cust.notes}) yang jatuh tempo pada tanggal ${cust.dueDate}.\n\nJika ${greeting} berkenan, pembayarannya bisa dititipkan ke toko atau via transfer ya. Terima kasih banyak atas kerja sama dan langganannya selama ini 🙏😊`;
  } else if (isToday) {
    message = `Halo ${cust.name}, selamat siang, semoga harinya berkah dan lancar ya ${greeting} 🙏\n\nSekadar mengingatkan catatan titipan belanja sebesar *${formatRupiah(cust.debtAmount)}* (${cust.notes}) yang jatuh tempo *hari ini*.\n\nBila mau dititipkan atau butuh nomor rekening transfer, kabari kami ya. Terima kasih banyak ${greeting} 🙏`;
  } else {
    message = `Halo ${cust.name}, semoga sehat selalu ya ${greeting} 🙏\n\nSekadar mengabarkan catatan belanja kemarin sebesar *${formatRupiah(cust.debtAmount)}* (${cust.notes}) yang jatuh tempo pada ${cust.dueDate}.\n\nTerima kasih banyak atas kepercayaannya selalu belanja di toko kami 🙏`;
  }

  document.getElementById('modal-wa-text').value = message;
  document.getElementById('modal-wa-reminder').classList.remove('hidden');
}

function closeWaModal() {
  document.getElementById('modal-wa-reminder').classList.add('hidden');
}

function copyModalWaText() {
  const text = document.getElementById('modal-wa-text').value;
  navigator.clipboard.writeText(text);
  const label = document.getElementById('btn-modal-copy-label');
  label.innerText = 'Tersalin! ✓';
  setTimeout(() => { label.innerText = 'Salin Teks'; }, 2000);
}

function sendDirectWhatsApp() {
  const text = document.getElementById('modal-wa-text').value;
  const phone = state.selectedCustomerForWa?.phone || '';
  let formattedPhone = phone.replace(/[^0-9]/g, '');
  if (formattedPhone.startsWith('0')) {
    formattedPhone = '62' + formattedPhone.substring(1);
  }
  const url = `https://wa.me/${formattedPhone}?text=${encodeURIComponent(text)}`;
  window.open(url, '_blank');
}

// ==================== TAB 5: KALKULATOR HARGA & MARGIN ====================
function updateMarginSlider(val) {
  document.getElementById('calc-margin-val').innerText = val + '%';
  calculatePricingTiers();
}

function calculatePricingTiers() {
  const costPrice = parseInt(document.getElementById('calc-cost-price')?.value, 10) || 0;
  const packCost = parseInt(document.getElementById('calc-pack-cost')?.value, 10) || 0;
  const opsCost = parseInt(document.getElementById('calc-ops-cost')?.value, 10) || 0;
  const targetMargin = parseInt(document.getElementById('calc-target-margin')?.value, 10) || 20;

  const totalBaseCost = costPrice + packCost + opsCost;
  document.getElementById('calc-total-base-cost').innerText = formatRupiah(totalBaseCost);

  // Rumus Margin Murni: Harga Jual = Modal / (1 - Margin%)
  // 1. Eceran
  const retailMarginRatio = targetMargin / 100;
  const retailPrice = retailMarginRatio < 1 ? Math.round(totalBaseCost / (1 - retailMarginRatio)) : totalBaseCost;
  const retailProfit = retailPrice - totalBaseCost;

  document.getElementById('tier-retail-margin').innerText = `Margin ${targetMargin}%`;
  document.getElementById('tier-retail-price').innerText = formatRupiah(retailPrice);
  document.getElementById('tier-retail-profit').innerText = `Laba: ${formatRupiah(retailProfit)} / unit`;

  // 2. Grosir (Margin ~12%)
  const wholesaleMarginRatio = 0.12;
  const wholesalePrice = Math.round(totalBaseCost / (1 - wholesaleMarginRatio));
  const wholesaleProfit = wholesalePrice - totalBaseCost;

  document.getElementById('tier-wholesale-price').innerText = formatRupiah(wholesalePrice);
  document.getElementById('tier-wholesale-profit').innerText = `Laba: ${formatRupiah(wholesaleProfit)} / unit`;

  // 3. Reseller (Margin ~16%)
  const resellerMarginRatio = 0.16;
  const resellerPrice = Math.round(totalBaseCost / (1 - resellerMarginRatio));
  const resellerProfit = resellerPrice - totalBaseCost;

  document.getElementById('tier-reseller-price').innerText = formatRupiah(resellerPrice);
  document.getElementById('tier-reseller-profit').innerText = `Laba: ${formatRupiah(resellerProfit)} / unit`;
}

// ==================== TAB 6: ASISTEN TEMANUSAHA ====================
function renderChatHistory() {
  const container = document.getElementById('chat-messages-container');
  if (!container) return;

  // Render markdown dasar dari Gemini AI: bold, italic, bullet, newline
  function formatAiText(text) {
    if (!text) return '';
    return text
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/_(.+?)_/g, '<em>$1</em>')
      .replace(/^• (.+)$/gm, '<li class="ml-3">$1</li>')
      .replace(/^- (.+)$/gm, '<li class="ml-3">$1</li>')
      .replace(/^\d+\. (.+)$/gm, '<li class="ml-3 list-decimal">$1</li>')
      .replace(/\n/g, '<br>');
  }

  container.innerHTML = state.chatHistory.map(msg => {
    const isAi = msg.sender === 'ai';
    const formattedText = isAi ? formatAiText(msg.text) : (msg.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>'));
    return `
      <div class="flex items-start space-x-2.5 ${isAi ? '' : 'flex-row-reverse space-x-reverse'}">
        <div class="w-8 h-8 rounded-full ${isAi ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-white'} flex items-center justify-center text-xs font-bold shrink-0">
          ${isAi ? 'TU' : 'Anda'}
        </div>
        <div class="max-w-lg p-3.5 rounded-2xl text-xs leading-relaxed ${isAi ? 'bg-white border border-slate-200 text-slate-800 shadow-sm' : 'bg-emerald-600 text-white'}">
          <div class="space-y-0.5">${formattedText}</div>
          <span class="text-[9px] block mt-1.5 opacity-60 text-right">${msg.time}</span>
        </div>
      </div>
    `;
  }).join('');

  container.scrollTop = container.scrollHeight;
}

function askQuickPrompt(promptText) {
  document.getElementById('chat-input').value = promptText;
  handleChatSubmit(new Event('submit'));
}

async function handleChatSubmit(e) {
  e.preventDefault();
  const input = document.getElementById('chat-input');
  const question = input.value.trim();
  if (!question) return;

  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  // Tambah chat user
  state.chatHistory.push({
    sender: 'user',
    time: timeStr,
    text: question
  });

  input.value = '';

  // Tampilkan loading bubble sementara menganalisis
  state.chatHistory.push({
    sender: 'ai',
    time: timeStr,
    text: '⏳ _Sedang menganalisis pembukuan toko Anda..._'
  });
  renderChatHistory();

  let aiReply = '';
  const geminiKey = getGeminiApiKey();

  // Jika kunci Gemini valid, coba panggil API online
  if (isValidGeminiKey(geminiKey)) {
    try {
      aiReply = await callGeminiAPI(question);
    } catch (err) {
      console.warn('Gemini Cloud API gagal, menggunakan Penasihat Bisnis Cerdas Lokal:', err);
      aiReply = generateSmartBusinessAdvice(question);
    }
  } else {
    // Gunakan Penasihat Bisnis Cerdas Lokal langsung secara cepat dan akurat
    await new Promise(r => setTimeout(r, 400));
    aiReply = generateSmartBusinessAdvice(question);
  }

  // Ganti loading bubble dengan jawaban analisis
  state.chatHistory[state.chatHistory.length - 1] = {
    sender: 'ai',
    time: timeStr,
    text: aiReply
  };

  saveState();
  renderChatHistory();
}

// ==================== TAB 7: IDE PROMOSI & PEMASARAN ====================
function renderMarketingOptions() {
  const select = document.getElementById('promo-product-select');
  if (!select) return;

  select.innerHTML = state.products.map(p => {
    return `<option value="${p.id}">${p.name} (Stok: ${p.stock} ${p.unit} - ${formatRupiah(p.sellPrice)})</option>`;
  }).join('');

  generatePromoText();
}

function generatePromoText() {
  const prodId = document.getElementById('promo-product-select')?.value;
  const style = document.querySelector('input[name="promoStyle"]:checked')?.value || 'friendly';
  const prod = state.products.find(p => p.id === prodId) || state.products[0];

  if (!prod) return;

  let text = '';
  const badge = document.getElementById('promo-badge-style');

  if (style === 'friendly') {
    badge.innerText = 'Format Status WhatsApp Santai';
    text = `Halo bapak-ibu tetangga semuanya 🙏😊\n\nYang mau masak atau stok kebutuhan dapur, di Toko Berkah Barokah lagi ready *${prod.name}* nih.\n\nHarga bersahabat cuma *${formatRupiah(prod.sellPrice)}* aja per ${prod.unit}.\n\nBisa langsung mampir ke toko atau mau dititip anterin ke rumah juga bisa ya. Yang mau pesan silakan balas chat ini ya Bu/Pak 🙏`;
  } else if (style === 'bundle') {
    badge.innerText = 'Format Paket Hemat Cuci Gudang';
    text = `🔥 *PROMO PAKET HEMAT MINGGU INI!* 🔥\n\nDapatkan *${prod.name}* dengan harga spesial hemat hanya *${formatRupiah(prod.sellPrice)}*!\n\n💡 _Tips Dapur:_ Cocok banget disandingkan dengan bahan pokok lainnya buat stok masak sekeluarga seminggu ke depan.\n\nStok terbatas ya Bun, siapa cepat dia dapat. Yuk amankan sebelum kehabisan, chat kami sekarang juga ya! 🙏✨`;
  } else if (style === 'story') {
    badge.innerText = 'Format Cerita / Edukasi';
    text = `Banyak yang tanya ke kami: _"Kenapa ${prod.name} di Toko Berkah Barokah selalu jadi langganan ibu-ibu?"_\n\nJawabannya karena kualitasnya selalu terjaga, barang baru dari distributor, dan harganya tetap ramah di kantong (${formatRupiah(prod.sellPrice)}).\n\nYuk pastikan stok dapur keluarga tetap aman hari ini. Mampir ke Toko Berkah Barokah ya ibu-ibu! 🙏😊`;
  } else if (style === 'urgent') {
    badge.innerText = 'Format Gercep / Stok Terbatas';
    text = `⚠️ *KABAR KILAT: Sisa ${prod.stock} ${prod.unit} Terakhir!* ⚠️\n\nUntuk pelanggan setia, *${prod.name}* sisa ${prod.stock} ${prod.unit} lagi sebelum kiriman distributor minggu depan.\n\nHarga tetap normal *${formatRupiah(prod.sellPrice)}*.\n\nYang butuh buat masak hari ini atau besok, langsung amankan sebelum keduluan tetangga ya Bun. Chat sekarang! 🙏`;
  }

  document.getElementById('promo-output-text').value = text;
}

function copyPromoText() {
  const text = document.getElementById('promo-output-text').value;
  navigator.clipboard.writeText(text);
  const label = document.getElementById('btn-copy-promo-label');
  label.innerText = 'Tersalin! ✓';
  setTimeout(() => { label.innerText = 'Salin Teks'; }, 2000);
}

function sharePromoWhatsApp() {
  const text = document.getElementById('promo-output-text').value;
  const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
  window.open(url, '_blank');
}

// ==================== NAVIGASI TAB & MENU GARIS TIGA ====================
function toggleSideMenu() {
  const container = document.getElementById('side-menu-container');
  if (!container) return;
  if (container.classList.contains('hidden')) {
    openSideMenu();
  } else {
    closeSideMenu();
  }
}

function openSideMenu() {
  const container = document.getElementById('side-menu-container');
  if (!container) return;
  container.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeSideMenu() {
  const container = document.getElementById('side-menu-container');
  if (!container) return;
  container.classList.add('hidden');
  document.body.style.overflow = '';
}

function selectMenu(tabId) {
  closeSideMenu();
  switchTab(tabId);
}

function switchTab(tabId) {
  state.activeTab = tabId;
  const tabs = ['dashboard', 'cashier', 'inventory', 'debts', 'pricing', 'assistant', 'marketing', 'subscription', 'settings'];
  const titles = {
    dashboard: '📊 Kondisi Usaha',
    cashier: '⚡ Catat Cepat',
    inventory: '📦 Stok & Belanja Barang',
    debts: '📒 Buku Piutang',
    pricing: '🏷️ Kalkulator Harga',
    assistant: '💬 Tanya TemanUsaha',
    marketing: '📢 Ide Promosi',
    subscription: '💳 Perpanjang Sewa Aplikasi',
    settings: '⚙️ Pengaturan Toko & Akun'
  };

  const pillTitle = document.getElementById('header-active-page-title');
  if (pillTitle && titles[tabId]) {
    pillTitle.innerText = titles[tabId];
  }

  tabs.forEach(t => {
    const section = document.getElementById(`tab-${t}`);
    const topBtn = document.getElementById(`tab-btn-${t}`);
    const drawerBtn = document.getElementById(`drawer-btn-${t}`);

    if (t === tabId) {
      if (section) section.classList.remove('hidden');
      if (topBtn) topBtn.className = 'tab-btn py-2.5 px-3 rounded-none border-b-2 border-emerald-600 text-emerald-700 font-bold flex items-center space-x-1.5 whitespace-nowrap';
      if (drawerBtn) drawerBtn.className = 'w-full flex items-center justify-between p-3 rounded-xl transition-all text-left group bg-emerald-50 text-emerald-800 font-bold border border-emerald-200/60 shadow-sm';
    } else {
      if (section) section.classList.add('hidden');
      if (topBtn) topBtn.className = 'tab-btn py-2.5 px-3 rounded-none border-b-2 border-transparent text-slate-600 hover:text-slate-900 flex items-center space-x-1.5 whitespace-nowrap';
      if (drawerBtn) drawerBtn.className = 'w-full flex items-center justify-between p-3 rounded-xl transition-all text-left group hover:bg-slate-50 text-slate-700 font-semibold border border-transparent';
    }
  });

  if (tabId === 'assistant') {
    renderChatHistory();
  }
}

// ==================== IDENTITAS TOKO & PROFIL ====================

/**
 * Render logo toko: mendukung gambar Base64/URL dan karakter emoji.
 */
function renderLogoElement(element, logoValue, altName = 'Logo Toko') {
  if (!element) return;
  const logo = logoValue || '🏪';
  if (typeof logo === 'string' && (logo.startsWith('data:image/') || logo.startsWith('http://') || logo.startsWith('https://') || logo.startsWith('blob:'))) {
    element.innerHTML = `<img src="${logo}" alt="${altName}" class="w-full h-full object-cover rounded-xl">`;
  } else {
    element.innerHTML = `<span class="flex items-center justify-center w-full h-full">${logo}</span>`;
  }
}

function renderStoreProfile() {
  const profile = state.storeProfile || DEFAULT_STORE_PROFILE;
  const isAdmin = isSuperAdmin(state.currentUser);

  // Header Logo & Judul
  const headerLogo = document.getElementById('header-store-logo');
  if (headerLogo) {
    if (isAdmin) {
      headerLogo.innerHTML = `<span class="flex items-center justify-center w-full h-full text-xl">👑</span>`;
    } else {
      renderLogoElement(headerLogo, profile.logo, profile.name);
    }
  }

  const storeTitle = document.getElementById('store-title');
  if (storeTitle) {
    if (isAdmin) {
      storeTitle.innerText = `Pusat TemanUsaha • Super Admin System`;
    } else {
      storeTitle.innerText = `${profile.name} • ${profile.type}`;
    }
  }

  const userBtnLabel = document.getElementById('header-user-btn-label');
  if (userBtnLabel) {
    userBtnLabel.innerText = state.currentUser ? (profile.name.length > 12 ? profile.name.substring(0, 12) + '...' : profile.name) : 'Daftar / Masuk';
  }

  // Drawer (Menu Samping)
  const drawerLogo = document.getElementById('drawer-store-logo');
  if (drawerLogo) {
    if (isAdmin) {
      drawerLogo.innerHTML = `<span class="flex items-center justify-center w-full h-full text-xl">👑</span>`;
    } else {
      renderLogoElement(drawerLogo, profile.logo, profile.name);
    }
  }

  const drawerName = document.getElementById('drawer-store-name');
  if (drawerName) drawerName.innerText = isAdmin ? 'Super Admin Andi Zulkifli' : profile.name;

  const drawerType = document.getElementById('drawer-business-type');
  if (drawerType) drawerType.innerText = isAdmin ? 'Pusat Kontrol & Lisensi UMKM' : profile.type;

  const drawerPhone = document.getElementById('drawer-user-phone');
  if (drawerPhone) {
    drawerPhone.innerText = state.currentUser ? (state.currentUser.phone || state.currentUser.email || 'Akun Aktif') : 'Mode Demo';
  }

  // Settings Tab (Tab 9)
  const settingsLogo = document.getElementById('settings-logo-preview');
  if (settingsLogo) renderLogoElement(settingsLogo, profile.logo, profile.name);

  const settingsName = document.getElementById('settings-store-name');
  if (settingsName && document.activeElement !== settingsName) settingsName.value = profile.name;

  const settingsType = document.getElementById('settings-business-type');
  if (settingsType && document.activeElement !== settingsType) settingsType.value = profile.type;

  const settingsPhone = document.getElementById('settings-store-phone');
  if (settingsPhone && document.activeElement !== settingsPhone) settingsPhone.value = profile.phone;

  const settingsAddress = document.getElementById('settings-store-address');
  if (settingsAddress && document.activeElement !== settingsAddress) settingsAddress.value = profile.address || '';

  const settingsEmail = document.getElementById('settings-account-email');
  if (settingsEmail) settingsEmail.value = profile.email || (state.currentUser ? state.currentUser.email : 'pemilik@toko.com');

  // Update status integrasi Gemini API
  updateGeminiKeyUI();

  // Kontrol Akses Super Admin: HANYA tampil jika login resmi sebagai Super Admin Andi Zulkifli
  const drawerAdminBtn = document.getElementById('drawer-admin-btn');
  if (drawerAdminBtn) drawerAdminBtn.style.display = isAdmin ? 'flex' : 'none';
}

function selectStoreLogo(emoji) {
  if (!state.storeProfile) state.storeProfile = { ...DEFAULT_STORE_PROFILE };
  state.storeProfile.logo = emoji;
  if (state.currentUser) {
    state.currentUser.logo = emoji;
    localStorage.setItem('temanusaha_active_user', JSON.stringify(state.currentUser));
    try {
      let accounts = JSON.parse(localStorage.getItem('temanusaha_registered_accounts') || '[]');
      const idx = accounts.findIndex(a => a.storeId === state.currentUser.storeId || a.email === state.currentUser.email);
      if (idx !== -1) {
        accounts[idx].logo = emoji;
        localStorage.setItem('temanusaha_registered_accounts', JSON.stringify(accounts));
      }
    } catch(err) {}
  }
  saveState();
  renderStoreProfile();
}

/**
 * Mengunggah dan membaca foto / logo toko dari penyimpanan HP atau Laptop klien.
 * Otomatis diubah menjadi Base64 Data URL dan disimpan ke profil toko & localStorage.
 */
function handleStoreLogoUpload(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  // Batas ukuran 2MB agar hemat penyimpanan localStorage
  if (file.size > 2 * 1024 * 1024) {
    alert('Ukuran file foto / logo maksimal 2MB. Silakan pilih foto dengan resolusi lebih kecil.');
    event.target.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = function(e) {
    const dataUrl = e.target.result;
    if (!state.storeProfile) state.storeProfile = { ...DEFAULT_STORE_PROFILE };
    state.storeProfile.logo = dataUrl;

    if (state.currentUser) {
      state.currentUser.logo = dataUrl;
      localStorage.setItem('temanusaha_active_user', JSON.stringify(state.currentUser));
      try {
        let accounts = JSON.parse(localStorage.getItem('temanusaha_registered_accounts') || '[]');
        const idx = accounts.findIndex(a => a.storeId === state.currentUser.storeId || a.email === state.currentUser.email);
        if (idx !== -1) {
          accounts[idx].logo = dataUrl;
          localStorage.setItem('temanusaha_registered_accounts', JSON.stringify(accounts));
        }
      } catch(err) {}
    }

    saveState({ syncCatalog: true });
    renderStoreProfile();
    alert('✅ Foto / Logo toko berhasil diperbarui & disinkronkan ke Katalog Pembeli!');
  };
  reader.readAsDataURL(file);
}

function saveStoreProfileSettings() {
  const nameEl = document.getElementById('settings-store-name');
  const typeEl = document.getElementById('settings-business-type');
  const phoneEl = document.getElementById('settings-store-phone');
  const addressEl = document.getElementById('settings-store-address');

  if (!nameEl || !nameEl.value.trim()) {
    alert('Nama toko tidak boleh kosong!');
    return;
  }

  if (!state.storeProfile) state.storeProfile = { ...DEFAULT_STORE_PROFILE };
  state.storeProfile.name = nameEl.value.trim();
  state.storeProfile.type = typeEl ? typeEl.value : state.storeProfile.type;
  state.storeProfile.phone = phoneEl ? phoneEl.value.trim() : state.storeProfile.phone;
  state.storeProfile.address = addressEl ? addressEl.value.trim() : state.storeProfile.address;

  saveState({ syncCatalog: true });
  renderStoreProfile();
  alert('✅ Profil toko berhasil diperbarui & disinkronkan ke Katalog Pembeli!');
}

function handleChangePassword() {
  const newPass = document.getElementById('settings-new-pass');
  const confirmPass = document.getElementById('settings-confirm-pass');

  if (!newPass || !newPass.value) {
    alert('Silakan masukkan password baru!');
    return;
  }

  if (newPass.value.length < 6) {
    alert('Password baru minimal 6 karakter!');
    return;
  }

  if (newPass.value !== confirmPass.value) {
    alert('Konfirmasi password tidak cocok! Silakan periksa kembali.');
    return;
  }

  // Update password in local accounts
  if (state.currentUser && state.currentUser.email) {
    try {
      const rawAccounts = localStorage.getItem('temanusaha_registered_accounts') || '[]';
      const accounts = JSON.parse(rawAccounts);
      const accIndex = accounts.findIndex(a => a.email === state.currentUser.email || a.phone === state.currentUser.phone);
      if (accIndex !== -1) {
        accounts[accIndex].password = newPass.value;
        localStorage.setItem('temanusaha_registered_accounts', JSON.stringify(accounts));
      }
    } catch (e) {}
  }

  newPass.value = '';
  confirmPass.value = '';
  alert('🔑 Password berhasil diperbarui!');
}

// ==================== MASA AKTIF & PERPANJANGAN SEWA ====================
function updateSubscriptionUI() {
  const headerSubText = document.getElementById('header-subscription-text');
  const headerSubIcon = document.getElementById('header-subscription-icon');
  const headerSubBadge = document.getElementById('header-subscription-badge');

  // SUPER ADMIN: AKSES PENUH PERMANEN / SELAMANYA
  if (isSuperAdmin(state.currentUser)) {
    state.subscription = { plan: 'lifetime', expiresAt: '2099-12-31T23:59:59.000Z' };

    if (headerSubText) headerSubText.innerText = 'Aktif Selamanya';
    if (headerSubIcon) headerSubIcon.innerText = '👑';
    if (headerSubBadge) {
      headerSubBadge.className = 'flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold transition-all shadow-sm';
      headerSubBadge.title = 'Super Admin TemanUsaha: Akses Penuh Selamanya';
    }

    const drawerSubStatus = document.getElementById('drawer-sub-status');
    if (drawerSubStatus) {
      drawerSubStatus.innerText = '👑 Super Admin (Akses Selamanya)';
      drawerSubStatus.className = 'font-bold text-amber-300 text-[11px]';
    }

    const drawerBadgeSub = document.getElementById('drawer-badge-sub');
    if (drawerBadgeSub) {
      drawerBadgeSub.innerText = 'Super Admin';
      drawerBadgeSub.className = 'text-[10px] bg-amber-400 text-slate-900 border border-amber-500 px-2 py-0.5 rounded-full font-extrabold';
    }

    const subCardBadge = document.getElementById('sub-card-badge');
    if (subCardBadge) subCardBadge.innerText = '👑 Super Admin (Lisensi Permanen Selamanya)';

    const subRemainingDays = document.getElementById('sub-remaining-days');
    if (subRemainingDays) subRemainingDays.innerText = 'Aktif Selamanya';

    const subExpiryDate = document.getElementById('sub-expiry-date');
    if (subExpiryDate) subExpiryDate.innerText = 'Akses Penuh Tanpa Batas Waktu';
    return;
  }

  if (!state.subscription || !state.subscription.expiresAt) {
    state.subscription = { ...DEFAULT_SUBSCRIPTION };
  }

  const expiresTime = new Date(state.subscription.expiresAt).getTime();
  const now = Date.now();
  const diffMs = expiresTime - now;
  const remainingDays = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  const isExpired = remainingDays <= 0;

  // Format expiry date (contoh: 28 Nov 2026)
  const expiryDateObj = new Date(state.subscription.expiresAt);
  const formattedExpiry = expiryDateObj.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });

  // Header Badge untuk Toko Klien
  if (headerSubText) {
    if (isExpired) {
      headerSubText.innerText = 'Sewa Habis';
    } else if (state.subscription.plan === 'trial') {
      headerSubText.innerText = `Trial ${remainingDays} Hari`;
    } else {
      headerSubText.innerText = `Aktif ${remainingDays} Hari`;
    }
  }
  if (headerSubIcon) {
    headerSubIcon.innerText = isExpired ? '⚠️' : '⭐';
  }
  if (headerSubBadge) {
    headerSubBadge.className = isExpired
      ? 'flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-900 border border-red-300 text-[11px] font-bold transition-all shadow-sm'
      : 'flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold transition-all shadow-sm';
  }

  // Drawer Badge
  const drawerSubStatus = document.getElementById('drawer-sub-status');
  if (drawerSubStatus) {
    if (isExpired) {
      drawerSubStatus.innerText = 'Masa Sewa Habis';
      drawerSubStatus.className = 'font-bold text-red-300 text-[11px]';
    } else if (state.subscription.plan === 'trial') {
      drawerSubStatus.innerText = `Trial ${remainingDays} Hari Aktif`;
      drawerSubStatus.className = 'font-bold text-amber-300 text-[11px]';
    } else {
      drawerSubStatus.innerText = `Langganan Aktif (${remainingDays} Hari)`;
      drawerSubStatus.className = 'font-bold text-emerald-200 text-[11px]';
    }
  }

  const drawerBadgeSub = document.getElementById('drawer-badge-sub');
  if (drawerBadgeSub) {
    drawerBadgeSub.innerText = isExpired ? 'Habis' : (state.subscription.plan === 'trial' ? 'Trial' : 'Premium');
  }

  // Tab 8 Elements
  const subCardBadge = document.getElementById('sub-card-badge');
  if (subCardBadge) {
    subCardBadge.innerText = isExpired ? 'Masa Sewa Habis' : (state.subscription.plan === 'trial' ? 'Masa Uji Coba Gratis (Free 1 Bulan)' : 'Paket Langganan Aktif');
  }

  const subRemainingDays = document.getElementById('sub-remaining-days');
  if (subRemainingDays) {
    subRemainingDays.innerText = `${remainingDays} Hari`;
  }

  const subExpiryDate = document.getElementById('sub-expiry-date');
  if (subExpiryDate) {
    subExpiryDate.innerText = `Aktif sampai ${formattedExpiry}`;
  }
}

function openPaymentModal(planId, planName, amount) {
  state.currentPaymentPlan = { id: planId, name: planName, amount: amount };

  const titleEl = document.getElementById('pay-modal-title');
  if (titleEl) titleEl.innerText = planName;

  const amountEl = document.getElementById('pay-modal-amount');
  if (amountEl) amountEl.innerText = formatRupiah(amount);

  const modal = document.getElementById('modal-payment');
  if (modal) modal.classList.remove('hidden');
}

function closePaymentModal() {
  const modal = document.getElementById('modal-payment');
  if (modal) modal.classList.add('hidden');
}

function copyPaymentNumber() {
  const numEl = document.getElementById('pay-account-number');
  const text = numEl ? numEl.innerText.trim() : '123-456-7890';
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).then(() => {
      alert('Nomor rekening/virtual account berhasil disalin: ' + text);
    });
  } else {
    alert('Nomor rekening/virtual account: ' + text);
  }
}

function confirmPaymentWhatsApp() {
  const plan = state.currentPaymentPlan || { name: 'Paket Sewa', amount: 150000 };
  const store = state.storeProfile || DEFAULT_STORE_PROFILE;
  const user = state.currentUser || {};

  const message = `Halo Super Admin TemanUsaha (Pak Andi), saya ingin melakukan perpanjangan sewa aplikasi kasir:\n\n• Nama Toko: ${store.name}\n• Jenis Usaha: ${store.type}\n• Paket: ${plan.name}\n• Nominal: ${formatRupiah(plan.amount)}\n• No HP Toko: ${user.phone || store.phone || '-'}\n• Email: ${user.email || store.email || '-'}\n\nMohon bantuannya untuk aktivasi perpanjangan sewa toko saya. Terima kasih!`;

  const url = `https://api.whatsapp.com/send?phone=6282299777924&text=${encodeURIComponent(message)}`;
  window.open(url, '_blank');
  closePaymentModal();
}

function contactAdminWhatsApp(subject) {
  const store = state.storeProfile || DEFAULT_STORE_PROFILE;
  const message = `Halo Super Admin TemanUsaha (Pak Andi), saya pemilik Toko "${store.name}".\nSaya butuh informasi seputar: ${subject || 'Aplikasi TemanUsaha'}.`;
  const url = `https://api.whatsapp.com/send?phone=6282299777924&text=${encodeURIComponent(message)}`;
  window.open(url, '_blank');
}

// ==================== AUTH PORTAL (DAFTAR & MASUK) ====================
function openAuthModal() {
  const modal = document.getElementById('auth-portal-modal');
  if (!modal) return;
  // Pindahkan modal ke akhir body agar selalu di lapisan paling atas dari landing page
  document.body.appendChild(modal);
  modal.classList.remove('hidden');
  modal.style.display = 'flex';
  modal.style.position = 'fixed';
  modal.style.inset = '0';
  modal.style.zIndex = '99999';
  modal.style.pointerEvents = 'auto';
  
  const closeBtn = document.getElementById('auth-modal-close-btn') || modal.querySelector('button[onclick="closeAuthModal()"]');
  const modeTabs = document.getElementById('auth-mode-tabs');
  const demoWrap = document.getElementById('auth-demo-btn-wrap');
  const modalTitle = document.getElementById('auth-modal-title');
  const modalSub = document.getElementById('auth-modal-subtitle');

  if (STANDALONE_PRIVATE_MODE) {
    if (closeBtn) closeBtn.style.display = 'none';
    if (modeTabs) modeTabs.classList.add('hidden');
    if (demoWrap) demoWrap.classList.add('hidden');
    if (modalTitle) modalTitle.innerText = 'Login Kasir & Pembukuan';
    if (modalSub) modalSub.innerText = 'Akses Khusus Internal Toko • Data Tersinkron Aman';
  } else {
    if (closeBtn) closeBtn.style.display = 'flex';
    if (modeTabs) modeTabs.classList.remove('hidden');
    if (demoWrap) demoWrap.classList.remove('hidden');
    if (modalTitle) modalTitle.innerText = 'Akun Toko TemanUsaha';
    if (modalSub) modalSub.innerText = '1 Akun untuk 1 Toko • Data aman tersinkron di Cloud';
  }

  if (typeof closeSideMenu === 'function') closeSideMenu();
}

function closeAuthModal() {
  if (STANDALONE_PRIVATE_MODE && !state.currentUser) {
    return;
  }
  const modal = document.getElementById('auth-portal-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.style.display = 'none';
  
  // Jika landing page masih tampil dan user sudah login, hapus landing page & restore app
  if (state.currentUser) {
    removeLandingPageAndRestoreApp();
  } else {
    // Jika belum login, pastikan landing page publik terlihat
    const landing = document.getElementById('public-landing-page');
    if (!landing) {
      showPublicLandingPage();
    }
  }
}

// Pastikan fungsi auth tersedia di window global
window.openAuthModal = openAuthModal;
window.closeAuthModal = closeAuthModal;
window.switchAuthMode = switchAuthMode;

/**
 * Menghapus landing/store page overlay dan menampilkan kembali app shell utama.
 */
function removeLandingPageAndRestoreApp() {
  const modal = document.getElementById('auth-portal-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }

  const landing = document.getElementById('public-landing-page');
  if (landing) landing.remove();
  
  const storePage = document.getElementById('store-public-page');
  if (storePage) storePage.remove();
  
  const notFoundPage = document.getElementById('store-not-found-page');
  if (notFoundPage) notFoundPage.remove();
  
  const appMain = document.getElementById('main-app-shell');
  if (appMain) appMain.style.display = 'block';
  
  const header = document.getElementById('main-header');
  if (header) header.style.display = 'block';
  
  const sideMenu = document.getElementById('side-menu-container');
  if (sideMenu) sideMenu.style.display = '';
}

/**
 * Sinkronisasi URL browser ke query parameter slug toko (?toko=slug)
 */
function syncStoreUrl(store) {
  if (!store) return;
  if (STANDALONE_PRIVATE_MODE) {
    try {
      if (window.location.search) {
        window.history.replaceState({}, '', window.location.origin + window.location.pathname);
      }
    } catch (e) {}
    return;
  }
  try {
    const isAdm = isSuperAdmin(store);
    const slug = isAdm ? 'admin' : (store.slug || (store.storeName ? store.storeName.toLowerCase().replace(/[^a-z0-9]/g, '') : ''));
    if (slug) {
      const baseUrl = window.location.origin + window.location.pathname;
      const targetUrl = `${baseUrl}?toko=${slug}`;
      if (window.location.search !== `?toko=${slug}`) {
        window.history.replaceState({ toko: slug }, '', targetUrl);
      }
    }
  } catch (e) {}
}
window.syncStoreUrl = syncStoreUrl;

function switchAuthMode(mode) {
  if (STANDALONE_PRIVATE_MODE && mode === 'register') {
    mode = 'login';
  }
  const regTab = document.getElementById('auth-tab-reg');
  const loginTab = document.getElementById('auth-tab-login');
  const regForm = document.getElementById('form-register-store');
  const loginForm = document.getElementById('form-login-store');
  const verifyView = document.getElementById('view-email-verification');

  if (mode === 'verify') {
    if (regForm) regForm.classList.add('hidden');
    if (loginForm) loginForm.classList.add('hidden');
    if (verifyView) verifyView.classList.remove('hidden');
    return;
  }

  if (verifyView) verifyView.classList.add('hidden');

  if (mode === 'register') {
    if (regTab) regTab.className = 'py-2.5 rounded-lg bg-white text-emerald-800 shadow-sm transition-all flex items-center justify-center space-x-1.5';
    if (loginTab) loginTab.className = 'py-2.5 rounded-lg text-slate-600 hover:text-slate-900 transition-all flex items-center justify-center space-x-1.5';
    if (regForm) regForm.classList.remove('hidden');
    if (loginForm) loginForm.classList.add('hidden');
  } else {
    if (regTab) regTab.className = 'py-2.5 rounded-lg text-slate-600 hover:text-slate-900 transition-all flex items-center justify-center space-x-1.5';
    if (loginTab) loginTab.className = 'py-2.5 rounded-lg bg-white text-emerald-800 shadow-sm transition-all flex items-center justify-center space-x-1.5';
    if (regForm) regForm.classList.add('hidden');
    if (loginForm) loginForm.classList.remove('hidden');

    // FITUR INGAT SAYA (REMEMBER ME): Otomatis isi email & password dari perangkat
    try {
      const rememberedRaw = localStorage.getItem('temanusaha_remembered_user');
      if (rememberedRaw) {
        const rem = JSON.parse(rememberedRaw);
        const identInput = document.getElementById('login-identifier');
        const passInput = document.getElementById('login-pass');
        const remCheck = document.getElementById('login-remember-me');
        if (identInput && rem.email) identInput.value = rem.email;
        else if (identInput && rem.phone) identInput.value = rem.phone;
        if (passInput && rem.password) passInput.value = rem.password;
        if (remCheck) remCheck.checked = true;

        // Tampilkan info ramah bahwa akun sudah terisi
        let infoBadge = document.getElementById('remembered-account-info');
        if (!infoBadge && loginForm) {
          infoBadge = document.createElement('div');
          infoBadge.id = 'remembered-account-info';
          infoBadge.className = 'p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center space-x-2';
          loginForm.prepend(infoBadge);
        }
        if (infoBadge) {
          infoBadge.innerHTML = `<span>✓</span><span>Tersimpan: <strong>${rem.storeName || rem.email}</strong>. Siap masuk tanpa ketik ulang.</span>`;
        }
      }
    } catch(e) {}
  }
}


// ==================== SISTEM ANTI EMAIL PALSU (FIREBASE EMAIL VERIFICATION) ====================
let pendingRegistrationAccount = null;
let pendingRegistrationDemoData = null;

function showEmailVerificationScreen(email, accountData, demoData) {
  pendingRegistrationAccount = accountData;
  pendingRegistrationDemoData = demoData;
  
  const targetEl = document.getElementById('verify-email-target');
  if (targetEl) targetEl.innerText = email;

  switchAuthMode('verify');
}
window.showEmailVerificationScreen = showEmailVerificationScreen;

async function checkEmailVerificationStatus() {
  if (typeof firebase === 'undefined' || !firebase.auth) {
    alert('Layanan verifikasi sedang tidak terhubung ke internet.');
    return;
  }

  const user = firebase.auth().currentUser;
  if (!user) {
    alert('Sesi pendaftaran tidak ditemukan. Silakan login kembali dengan email dan password Anda.');
    switchAuthMode('login');
    return;
  }

  try {
    // Reload data user dari server Firebase untuk memeriksa status verifikasi terbaru
    await user.reload();

    if (user.emailVerified) {
      // Email valid & sudah terverifikasi!
      if (pendingRegistrationAccount) {
        completeVerifiedRegistration(pendingRegistrationAccount, pendingRegistrationDemoData);
      } else {
        alert('✅ Email Anda berhasil diverifikasi! Silakan masuk ke toko Anda.');
        switchAuthMode('login');
      }
    } else {
      alert('⚠️ Email belum terverifikasi!\n\nSilakan buka aplikasi Gmail/email Anda, cek folder Inbox atau Spam, dan klik tautan verifikasi yang kami kirimkan.\n\nSetelah itu, klik tombol ini kembali.');
    }
  } catch (err) {
    console.error('Error saat reload status user:', err);
    alert('Terjadi kesalahan saat memeriksa status verifikasi: ' + err.message);
  }
}
window.checkEmailVerificationStatus = checkEmailVerificationStatus;

async function resendVerificationEmail() {
  if (typeof firebase === 'undefined' || !firebase.auth) {
    alert('Layanan verifikasi sedang tidak terhubung.');
    return;
  }

  const user = firebase.auth().currentUser;
  if (!user) {
    alert('Sesi pendaftaran tidak ditemukan. Silakan masuk terlebih dahulu.');
    switchAuthMode('login');
    return;
  }

  try {
    await user.sendEmailVerification();
    alert('✓ Link verifikasi baru telah dikirimkan ke: ' + user.email + '\nSilakan periksa folder Inbox atau Spam email Anda.');
  } catch (err) {
    console.error('Gagal mengirim ulang email verifikasi:', err);
    alert('Gagal mengirim ulang email verifikasi: ' + err.message);
  }
}
window.resendVerificationEmail = resendVerificationEmail;

function completeVerifiedRegistration(account, demoData) {
  account.isEmailVerified = true;

  // Simpan ke daftar akun terdaftar
  let accounts = getRegisteredAccounts();
  const existingIdx = accounts.findIndex(a => a.email === account.email || a.phone === account.phone);
  if (existingIdx !== -1) {
    accounts[existingIdx] = account;
  } else {
    accounts.push(account);
  }
  localStorage.setItem('temanusaha_registered_accounts', JSON.stringify(accounts));
  localStorage.setItem('temanusaha_active_user', JSON.stringify(account));

  state.currentUser = account;
  state.storeProfile = {
    name: account.storeName,
    type: account.businessType,
    phone: account.phone,
    address: 'Alamat Toko Belum Diatur',
    logo: account.logo,
    email: account.email
  };

  if (demoData) {
    state.products = demoData.products || [];
    state.customers = demoData.customers || [];
    state.transactions = demoData.transactions || [];
    if (demoData.initialCash) state.initialCash = demoData.initialCash;
  }

  state.subscription = {
    plan: 'trial',
    planName: 'Masa Uji Coba Gratis (30 Hari)',
    status: 'active',
    startDate: new Date().toISOString(),
    expiresAt: account.expiresAt
  };

  saveState();
  
  try {
    const newUrl = window.location.origin + window.location.pathname + '?toko=' + account.slug;
    window.history.pushState({ toko: account.slug }, '', newUrl);
  } catch(e) {}

  removeLandingPageAndRestoreApp();
  renderAll();

  setTimeout(() => showStoreURLNotification(account.slug), 500);

  alert('🎉 Selamat! Email berhasil diverifikasi.\n\nToko "' + account.storeName + '" aktif dengan masa Uji Coba Gratis 30 Hari!');
}

async function handleRegisterSubmit(event) {
  if (event) event.preventDefault();
  if (STANDALONE_PRIVATE_MODE) {
    alert('Pendaftaran akun umum sedang dinonaktifkan (Mode Internal Toko).');
    switchAuthMode('login');
    return;
  }

  const storeName = document.getElementById('reg-store-name').value.trim();
  const businessType = document.getElementById('reg-business-type').value;
  const phone = document.getElementById('reg-phone').value.trim();
  const email = document.getElementById('reg-email').value.trim().toLowerCase();
  const pass = document.getElementById('reg-pass').value;
  const passConfirm = document.getElementById('reg-pass-confirm').value;

  if (pass.length < 6) {
    alert('Password minimal 6 karakter!');
    return;
  }

  if (pass !== passConfirm) {
    alert('Konfirmasi password tidak cocok dengan password yang dimasukkan!');
    return;
  }

  // Cek aturan: 1 nomor HP dan 1 email untuk 1 akun
  let accounts = [];
  try {
    const raw = localStorage.getItem('temanusaha_registered_accounts');
    if (raw) accounts = JSON.parse(raw);
  } catch (e) {
    accounts = [];
  }

  const existingPhone = accounts.find(a => a.phone === phone);
  if (existingPhone) {
    alert('Nomor WhatsApp ini sudah terdaftar! 1 nomor HP hanya untuk 1 akun toko. Silakan gunakan menu Masuk Toko.');
    switchAuthMode('login');
    return;
  }

  const existingEmail = accounts.find(a => a.email === email);
  if (existingEmail) {
    alert('Alamat email ini sudah terdaftar! 1 email hanya untuk 1 akun toko. Silakan gunakan menu Masuk Toko.');
    switchAuthMode('login');
    return;
  }

  // Siapkan data demo sesuai jenis usaha
  const demoData = getDemoDataForBusinessType(businessType, storeName);

  // Periksa apakah pengguna mengunggah foto / logo sendiri dari HP atau Laptop
  const logoFileInput = document.getElementById('reg-logo-file');
  let chosenLogo = demoData.logo || getBusinessEmoji(businessType);

  if (logoFileInput && logoFileInput.files && logoFileInput.files[0]) {
    const file = logoFileInput.files[0];
    if (file.size > 2 * 1024 * 1024) {
      alert('Ukuran file foto/logo maksimal 2MB!');
      return;
    }
    try {
      chosenLogo = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.onerror = () => resolve(demoData.logo || '🏪');
        reader.readAsDataURL(file);
      });
    } catch(err) {
      chosenLogo = demoData.logo || '🏪';
    }
  }

  // Buat akun baru dengan Free Trial 1 Bulan (30 Hari)
  const storeId = 'store-' + Date.now();
  const trialExpires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  
  // Generate slug URL unik untuk toko ini
  const baseSlug = generateSlug(storeName);
  let slug = baseSlug;
  // Pastikan slug unik (jika sudah ada, tambahkan angka)
  let slugCounter = 1;
  while (accounts.find(a => a.slug === slug)) {
    slug = baseSlug + slugCounter;
    slugCounter++;
  }

  const newAccount = {
    storeId: storeId,
    storeName: storeName,
    businessType: businessType,
    phone: phone,
    email: email,
    password: pass,
    slug: slug,
    logo: chosenLogo,
    productsCount: (demoData.products || []).length,
    expiresAt: trialExpires,
    createdAt: new Date().toISOString()
  };

  // ================= INTEGRASI FIREBASE AUTH DENGAN EMAIL VERIFICATION =================
  if (typeof firebase !== 'undefined' && firebase.auth) {
    try {
      // 1. Daftarkan akun baru ke Firebase Authentication
      const userCredential = await firebase.auth().createUserWithEmailAndPassword(email, pass);
      
      // 2. Kirim link verifikasi otomatis ke alamat email pengguna
      await userCredential.user.sendEmailVerification();
      
      newAccount.isEmailVerified = false;
      newAccount.firebaseUid = userCredential.user.uid;

      // 3. Tampilkan layar verifikasi email (toko belum dibuka sebelum link diklik)
      showEmailVerificationScreen(email, newAccount, demoData);
      return;
    } catch (fbErr) {
      console.warn('Firebase Auth Registration failed or offline:', fbErr);
      if (fbErr.code === 'auth/email-already-in-use') {
        alert('Alamat email ini sudah terdaftar di Firebase! Silakan masuk ke akun Anda.');
        switchAuthMode('login');
        return;
      } else if (fbErr.code === 'auth/invalid-email') {
        alert('Format alamat email tidak valid! Mohon gunakan email riil Anda.');
        return;
      } else if (fbErr.code === 'auth/weak-password') {
        alert('Password terlalu lemah! Gunakan kombinasi huruf dan angka minimal 6 karakter.');
        return;
      }
      // Jika jaringan offline/fallback lokal
      alert('Perhatian: Gagal mengirim email verifikasi otomatis (' + fbErr.message + '). Melanjutkan pendaftaran mode offline.');
      newAccount.isEmailVerified = true;
    }
  } else {
    newAccount.isEmailVerified = true;
  }

  // Fallback jika offline
  completeVerifiedRegistration(newAccount, demoData);
}

// ==================== SLUG & URL ROUTING ====================

/**
 * Menghasilkan slug URL dari nama toko.
 * Contoh: "Humaira Sembako & Harian" → "humairasembako"
 */
function generateSlug(storeName) {
  return storeName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // hapus aksen
    .replace(/[^a-z0-9\s]/g, '')     // hapus karakter spesial
    .replace(/\s+/g, '')              // hapus spasi
    .substring(0, 30);
}

/**
 * Mengambil parameter URL ?toko= dari query string.
 * Digunakan saat pertama kali halaman dibuka.
 */
function getTokoSlugFromURL() {
  const params = new URLSearchParams(window.location.search);
  return params.get('toko') || null;
}

/**
 * Menampilkan notifikasi URL toko setelah registrasi berhasil.
 */
function showStoreURLNotification(slug) {
  const baseUrl = window.location.hostname.endsWith('github.io') ? 'https://andhyz16.github.io/temanusaha' : window.location.origin;
  const storeUrl = `${baseUrl}/?toko=${slug}`;
  
  const notif = document.createElement('div');
  notif.id = 'store-url-notif';
  notif.className = 'fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] w-[92vw] max-w-md';
  notif.innerHTML = `
    <div class="bg-white border border-emerald-200 rounded-2xl shadow-2xl p-4 animate-bounce-in">
      <div class="flex items-start space-x-3">
        <div class="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-xl shrink-0">🔗</div>
        <div class="flex-1 min-w-0">
          <div class="font-extrabold text-slate-900 text-sm mb-1">URL Toko Anda Siap! 🎉</div>
          <div class="text-xs text-slate-500 mb-2">Bagikan tautan ini ke pelanggan agar mereka bisa melihat profil toko Anda:</div>
          <div class="flex items-center space-x-2 bg-slate-50 rounded-xl p-2.5 border border-slate-200">
            <code class="text-xs text-emerald-700 font-bold flex-1 break-all">${storeUrl}</code>
            <button onclick="copyStoreURL('${storeUrl}')" class="shrink-0 w-8 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center transition-colors" title="Salin URL">
              <svg xmlns="http://www.w3.org/2000/svg" class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg>
            </button>
          </div>
        </div>
        <button onclick="document.getElementById('store-url-notif').remove()" class="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-400 shrink-0">✕</button>
      </div>
    </div>
  `;
  document.body.appendChild(notif);
  
  // Auto-dismiss setelah 30 detik
  setTimeout(() => {
    const el = document.getElementById('store-url-notif');
    if (el) el.remove();
  }, 30000);
}

function copyStoreURL(url) {
  navigator.clipboard.writeText(url).then(() => {
    alert('✅ URL toko berhasil disalin!\n\n' + url);
  }).catch(() => {
    prompt('Salin URL toko Anda:', url);
  });
}

// ==================== SUPER ADMIN & PENGELOLAAN MEMBER ====================
const SUPER_ADMIN_CONFIG = {
  phone: '082299777924',
  email: 'andizulkifli28@gmail.com',
  name: 'Andi Zulkifli (Super Admin)',
  defaultPassword: 'admin123',
  role: 'super_admin'
};

const SEED_MEMBERS = [
  {
    storeId: 'store-superadmin',
    storeName: 'Pusat TemanUsaha (Super Admin)',
    businessType: 'Sistem SaaS & Lisensi',
    city: 'Makassar',
    phone: '082299777924',
    email: 'andizulkifli28@gmail.com',
    password: 'admin123',
    role: 'super_admin',
    slug: 'superadmin',
    logo: '👑',
    productsCount: 0,
    viewCount: 0,
    orderCount: 0,
    expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z'
  }
];

function initRegisteredAccounts() {
  let accounts = [];
  try {
    const raw = localStorage.getItem('temanusaha_registered_accounts');
    if (raw) accounts = JSON.parse(raw);
  } catch (e) {
    accounts = [];
  }

  // PEMBERSIHAN OTOMATIS: Buang semua akun toko sample bawaan lama
  const DUMMY_IDS = ['store-anw-beauty', 'store-haura-jewelry', 'store-berkah-barokah'];
  const DUMMY_EMAILS = ['atikah.nurfadhilah@gmail.com', 'khulafaurrasyidin04@gmail.com', 'pemilik@toko.com'];
  accounts = accounts.filter(a => !DUMMY_IDS.includes(a.storeId) && !DUMMY_EMAILS.includes(a.email));

  // Masukkan Super Admin jika belum ada
  const hasSuperAdmin = accounts.some(a => a.email === SUPER_ADMIN_CONFIG.email || a.phone === SUPER_ADMIN_CONFIG.phone);
  if (!hasSuperAdmin) {
    accounts.unshift({
      storeId: 'store-superadmin',
      storeName: 'Pusat TemanUsaha (Super Admin)',
      businessType: 'Sistem SaaS & Lisensi',
      city: 'Makassar',
      phone: SUPER_ADMIN_CONFIG.phone,
      email: SUPER_ADMIN_CONFIG.email,
      password: SUPER_ADMIN_CONFIG.defaultPassword,
      role: 'super_admin',
      slug: 'superadmin',
      logo: '👑',
      productsCount: 0,
      viewCount: 0,
      orderCount: 0,
      expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z'
    });
  }

  // Pastikan semua akun punya slug (untuk routing toko)
  accounts.forEach(acc => {
    if (!acc.slug && acc.storeName) {
      acc.slug = generateSlug(acc.storeName);
    }
  });

  localStorage.setItem('temanusaha_registered_accounts', JSON.stringify(accounts));
}

function getRegisteredAccounts() {
  try {
    const raw = localStorage.getItem('temanusaha_registered_accounts');
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function saveRegisteredAccounts(accounts) {
  localStorage.setItem('temanusaha_registered_accounts', JSON.stringify(accounts));
}

function isSuperAdmin(user) {
  if (!user) return false;
  return user.role === 'super_admin' ||
    user.email === 'andizulkifli28@gmail.com' ||
    user.phone === '082299777924' ||
    user.phone === '+6282299777924';
}

async function handleLoginSubmit(event) {
  if (event) event.preventDefault();

  const identifier = document.getElementById('login-identifier').value.trim().toLowerCase();
  const pass = document.getElementById('login-pass').value;
  const rememberCheckbox = document.getElementById('login-remember-me');
  const rememberMe = rememberCheckbox ? rememberCheckbox.checked : true;

  const accounts = getRegisteredAccounts();

  // Cek apakah identifier adalah akun Super Admin Andi Zulkifli
  const isSuperAdminUser = (identifier === 'andizulkifli28@gmail.com' || identifier === '082299777924' || identifier === '+6282299777924');

  const matched = accounts.find(a => 
    (a.email.toLowerCase() === identifier || a.phone.toLowerCase() === identifier || a.phone.replace(/^0/, '+62') === identifier) &&
    (a.password === pass || (isSuperAdminUser && pass === 'admin123'))
  );

  // Cek apakah email user sudah diverifikasi (kecuali Super Admin)
  if (matched && !isSuperAdminUser && matched.isEmailVerified === false) {
    // Periksa status verifikasi Firebase terbaru jika ada
    if (typeof firebase !== 'undefined' && firebase.auth) {
      try {
        const cred = await firebase.auth().signInWithEmailAndPassword(matched.email, pass);
        if (!cred.user.emailVerified) {
          showEmailVerificationScreen(matched.email, matched, null);
          alert('Akun Anda belum aktif! Silakan verifikasi email Anda terlebih dahulu.');
          return;
        } else {
          matched.isEmailVerified = true;
          localStorage.setItem('temanusaha_registered_accounts', JSON.stringify(accounts));
        }
      } catch (err) {
        showEmailVerificationScreen(matched.email, matched, null);
        return;
      }
    }
  }

  if (matched || (isSuperAdminUser && (pass === 'admin123' || pass.length >= 6))) {
    const userToSave = matched || {
      storeId: 'store-superadmin',
      storeName: 'Pusat TemanUsaha (Super Admin)',
      businessType: 'Sistem SaaS & Lisensi',
      city: 'Makassar',
      phone: '082299777924',
      email: 'andizulkifli28@gmail.com',
      password: pass,
      role: 'super_admin'
    };

    state.currentUser = userToSave;
    localStorage.setItem('temanusaha_active_user', JSON.stringify(userToSave));
    
    // Fitur Centang Ingat Saya (Remember Me)
    if (rememberMe) {
      localStorage.setItem('temanusaha_remembered_user', JSON.stringify(userToSave));
    }

    if (isSuperAdmin(userToSave)) {
      state.subscription = {
        plan: 'lifetime',
        planName: 'Super Admin Permanen',
        status: 'active',
        expiresAt: '2099-12-31T23:59:59.000Z'
      };
      const hasCustomProfileName = state.storeProfile && state.storeProfile.name &&
        state.storeProfile.name !== 'Pusat TemanUsaha' &&
        state.storeProfile.name !== 'Toko Berkah Mandiri';
      if (!hasCustomProfileName) {
        state.storeProfile = {
          name: STANDALONE_PRIVATE_MODE ? 'Toko Humaira' : 'Pusat TemanUsaha',
          type: STANDALONE_PRIVATE_MODE ? 'Toko Pakaian & Fashion' : 'Super Admin System',
          ownerName: 'Andi Zulkifli',
          phone: '082299777924',
          email: 'andizulkifli28@gmail.com',
          logo: STANDALONE_PRIVATE_MODE ? '🛍️' : '👑',
          address: 'Makassar'
        };
      }
    } else {
      loadStoreData(userToSave);
    }

    saveState();
    removeLandingPageAndRestoreApp();
    syncStoreUrl(userToSave);
    renderAll();

    if (isSuperAdmin(userToSave)) {
      alert(`👑 Selamat datang Bapak Andi Zulkifli!\nAnda masuk sebagai SUPER ADMIN TemanUsaha (Akses Selamanya).`);
    } else {
      alert(`👋 Selamat datang kembali di Toko "${userToSave.storeName}"!`);
    }
  } else {
    alert('Email/No WhatsApp atau Password salah! Periksa kembali atau gunakan opsi "Lupa Password?" untuk menghubungi Super Admin via WhatsApp.');
  }
}

function handleForgotPassword() {
  const ident = document.getElementById('login-identifier') ? document.getElementById('login-identifier').value.trim() : '';
  const message = `Halo Super Admin TemanUsaha (Pak Andi), saya lupa password akun toko saya:\n\n• Email / No WhatsApp Toko: ${ident || '(belum diisi)'}\n\nMohon bantuannya untuk reset password toko saya. Terima kasih!`;
  const url = `https://api.whatsapp.com/send?phone=6282299777924&text=${encodeURIComponent(message)}`;
  window.open(url, '_blank');
}

function handleLogout() {
  if (confirm('Apakah Anda yakin ingin keluar dari akun toko saat ini?')) {
    state.currentUser = null;
    localStorage.removeItem('temanusaha_active_user');
    // CATATAN: temanusaha_remembered_user SENGAJA DISIMPAN agar saat user masuk toko lagi,
    // data email dan passwordnya langsung otomatis terisi tanpa perlu mengetik ulang!
    state.storeProfile = { ...DEFAULT_STORE_PROFILE };
    closeSideMenu();
    
    // Reset URL browser ke halaman utama tanpa parameter ?toko=
    try {
      const baseUrl = window.location.origin + window.location.pathname;
      window.history.pushState({}, '', baseUrl);
    } catch(e) {}

    // Kembali ke tampilan awal beranda publik
    showPublicLandingPage();
    
    alert('Anda telah keluar dari akun toko. Sampai jumpa! 👋');
  }
}

// ==================== SUPER ADMIN MODAL & KONTROL LISENSI ====================
function openSuperAdminModal() {
  const modal = document.getElementById('super-admin-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  modal.style.display = 'flex';
  modal.style.zIndex = '9999';
  document.body.style.overflow = 'hidden';
  refreshAdminMemberList();
  renderAdminPinList();
}

function closeSuperAdminModal() {
  const modal = document.getElementById('super-admin-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.style.display = 'none';
  document.body.style.overflow = '';
}

function switchAdminTab(tab) {
  const btnMembers = document.getElementById('admin-tab-btn-members');
  const btnLicenses = document.getElementById('admin-tab-btn-licenses');
  const viewMembers = document.getElementById('admin-view-members');
  const viewLicenses = document.getElementById('admin-view-licenses');

  if (tab === 'members') {
    if (btnMembers) btnMembers.className = 'pb-3 border-b-2 border-emerald-600 text-emerald-700 flex items-center space-x-2 transition-all';
    if (btnLicenses) btnLicenses.className = 'pb-3 border-b-2 border-transparent text-slate-500 hover:text-slate-800 flex items-center space-x-2 transition-all';
    if (viewMembers) viewMembers.classList.remove('hidden');
    if (viewLicenses) viewLicenses.classList.add('hidden');
    refreshAdminMemberList();
  } else {
    if (btnMembers) btnMembers.className = 'pb-3 border-b-2 border-transparent text-slate-500 hover:text-slate-800 flex items-center space-x-2 transition-all';
    if (btnLicenses) btnLicenses.className = 'pb-3 border-b-2 border-emerald-600 text-emerald-700 flex items-center space-x-2 transition-all';
    if (viewMembers) viewMembers.classList.add('hidden');
    if (viewLicenses) viewLicenses.classList.remove('hidden');
    renderAdminPinList();
  }
}

function refreshAdminMemberList() {
  renderAdminMemberList();
}

function filterAdminStores() {
  renderAdminMemberList();
}

function renderAdminMemberList() {
  const listEl = document.getElementById('admin-store-list');
  const countEl = document.getElementById('admin-member-count');
  if (!listEl) return;

  const accounts = getRegisteredAccounts().filter(a => a.role !== 'super_admin');
  const search = (document.getElementById('admin-search-input')?.value || '').toLowerCase();
  const filterStatus = document.getElementById('admin-filter-status')?.value || 'all';

  const now = Date.now();

  const filtered = accounts.filter(acc => {
    const isExpired = acc.expiresAt ? new Date(acc.expiresAt).getTime() < now : false;
    
    // Status filter
    if (filterStatus === 'active' && isExpired) return false;
    if (filterStatus === 'expired' && !isExpired) return false;

    // Search filter
    if (search) {
      const matchName = (acc.storeName || '').toLowerCase().includes(search);
      const matchPhone = (acc.phone || '').toLowerCase().includes(search);
      const matchEmail = (acc.email || '').toLowerCase().includes(search);
      const matchCity = (acc.city || '').toLowerCase().includes(search);
      return matchName || matchPhone || matchEmail || matchCity;
    }
    return true;
  });

  if (countEl) countEl.innerText = filtered.length;

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="p-8 text-center bg-white rounded-2xl border border-slate-200 text-slate-500">
        <span class="text-3xl block mb-2">🔍</span>
        <p class="font-bold text-sm text-slate-700">Tidak ada toko yang sesuai pencarian.</p>
        <p class="text-xs text-slate-400 mt-1">Coba gunakan kata kunci lain atau segarkan data.</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = filtered.map(acc => {
    const expiresTime = acc.expiresAt ? new Date(acc.expiresAt).getTime() : now;
    const isExpired = expiresTime < now;
    const expiryStr = acc.expiresAt ? new Date(acc.expiresAt).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }) : 'Belum Diatur';

    const cleanPhone = (acc.phone || '').replace(/[^0-9]/g, '');
    const waNumber = cleanPhone.startsWith('0') ? '62' + cleanPhone.slice(1) : cleanPhone;

    return `
      <div class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm hover:shadow-md transition-shadow space-y-4">
        <!-- Card Top Bar: Logo, Nama, Status, Lokasi, Action Buka/Hapus -->
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center space-x-3">
            <div class="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-2xl shadow-inner shrink-0">
              ${acc.logo || '🏪'}
            </div>
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <h4 class="font-extrabold text-slate-900 text-base leading-tight">${acc.storeName}</h4>
                ${isExpired ? `
                  <span class="bg-red-100 text-red-700 border border-red-200 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center space-x-1">
                    <span>❌</span>
                    <span>EXPIRED</span>
                  </span>
                ` : `
                  <span class="bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center space-x-1">
                    <span>✓</span>
                    <span>AKTIF</span>
                  </span>
                `}
                <span class="text-slate-400 text-xs">•</span>
                <span class="text-xs font-semibold text-slate-500 flex items-center space-x-1">
                  <span>📍</span>
                  <span>${acc.city || acc.businessType || 'Indonesia'}</span>
                </span>
              </div>

              <!-- Detail Kontak -->
              <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 mt-1">
                <span class="flex items-center space-x-1">
                  <span>📱 WA:</span>
                  <strong class="font-mono text-slate-700">${acc.phone}</strong>
                </span>
                <span class="flex items-center space-x-1">
                  <span>✉️</span>
                  <span class="font-mono text-slate-600">${acc.email}</span>
                </span>
              </div>
            </div>
          </div>

          <!-- Quick Top Buttons: Buka Toko & Hapus -->
          <div class="flex items-center space-x-1.5 shrink-0">
            <button onclick="adminSwitchToStore('${acc.storeId}')" title="Buka Toko Ini di Layar" class="p-2 rounded-xl bg-slate-100 hover:bg-emerald-50 text-slate-600 hover:text-emerald-700 transition-colors">
              <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
              </svg>
            </button>
            <button onclick="adminDeleteStore('${acc.storeId}')" title="Hapus Toko" class="p-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 transition-colors">
              <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </button>
          </div>
        </div>

        <!-- Statistik Toko (Produk, Transaksi, S/d) -->
        <div class="flex flex-wrap items-center gap-3 text-xs bg-slate-50 p-2.5 rounded-xl border border-slate-100">
          <div class="flex items-center space-x-1 text-slate-700">
            <span>📦</span>
            <span class="font-bold">${acc.productsCount !== undefined ? acc.productsCount : 8} Produk</span>
          </div>
          <span class="text-slate-300">•</span>
          <div class="flex items-center space-x-1 text-slate-700">
            <span>👁️</span>
            <span>${acc.viewCount || 2}x Dilihat</span>
          </div>
          <span class="text-slate-300">•</span>
          <div class="flex items-center space-x-1 text-slate-700">
            <span>🛒</span>
            <span>${acc.orderCount || 0} Order</span>
          </div>
          <span class="text-slate-300">•</span>
          <div class="flex items-center space-x-1 ${isExpired ? 'text-red-700 font-extrabold' : 'text-slate-700'}">
            <span>⏳</span>
            <span>S/d: <strong>${expiryStr}</strong></span>
          </div>
        </div>

        <!-- Controls Perpanjangan & Quick Action Buttons -->
        <div class="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1 border-t border-slate-100 text-xs">
          <!-- Dropdown Perpanjang + Simpan -->
          <div class="flex items-center space-x-2">
            <span class="font-bold text-slate-700 whitespace-nowrap flex items-center space-x-1">
              <span>📅</span>
              <span>Perpanjang:</span>
            </span>
            <select id="select-extend-${acc.storeId}" class="border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 bg-white focus:outline-emerald-500">
              <option value="30">Standar • 1 Bulan (+30 Hari)</option>
              <option value="180">Hemat • 6 Bulan (+180 Hari)</option>
              <option value="365">Eksklusif • 1 Tahun (+365 Hari)</option>
            </select>
            <button onclick="adminExtendStore('${acc.storeId}')" class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold transition-all shadow-sm flex items-center space-x-1">
              <span>✓</span>
              <span>Simpan</span>
            </button>
          </div>

          <!-- Quick Action: Ingatkan WA & Buat PIN Khusus -->
          <div class="flex items-center space-x-2">
            <button onclick="adminRemindWA('${waNumber}', '${acc.storeName.replace(/'/g, "\\'")}', '${expiryStr}')" class="flex-1 sm:flex-none px-3.5 py-2 rounded-xl border border-emerald-300 text-emerald-800 hover:bg-emerald-50 font-bold transition-colors flex items-center justify-center space-x-1.5">
              <span>💬</span>
              <span>Ingatkan WA</span>
            </button>
            <button onclick="adminGenerateStorePin('${acc.storeId}', '${acc.storeName.replace(/'/g, "\\'")}', '${waNumber}')" class="flex-1 sm:flex-none px-3.5 py-2 rounded-xl border border-indigo-200 text-indigo-700 hover:bg-indigo-50 font-bold transition-colors flex items-center justify-center space-x-1.5">
              <span>🔑</span>
              <span>Buat PIN Khusus</span>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function adminExtendStore(storeId) {
  const selectEl = document.getElementById(`select-extend-${storeId}`);
  const days = selectEl ? parseInt(selectEl.value, 10) : 30;

  const accounts = getRegisteredAccounts();
  const accIndex = accounts.findIndex(a => a.storeId === storeId);
  if (accIndex === -1) return;

  const acc = accounts[accIndex];
  const now = Date.now();
  let baseTime = acc.expiresAt ? new Date(acc.expiresAt).getTime() : now;
  if (baseTime < now) baseTime = now; // Jika sudah kadaluarsa, hitung dari hari ini

  const newExpiry = new Date(baseTime + days * 24 * 60 * 60 * 1000).toISOString();
  acc.expiresAt = newExpiry;
  acc.status = 'active';

  saveRegisteredAccounts(accounts);

  // Jika yang diperpanjang adalah toko yang sedang dibuka di state
  if (state.currentUser && state.currentUser.storeId === storeId) {
    state.subscription.expiresAt = newExpiry;
    state.subscription.status = 'active';
    saveState();
  }

  const formattedNewDate = new Date(newExpiry).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });

  alert(`✅ Masa sewa Toko "${acc.storeName}" berhasil diperpanjang +${days} hari!\nMasa aktif baru: ${formattedNewDate}`);
  refreshAdminMemberList();
  renderAll();
}

function adminRemindWA(waNumber, storeName, expiryStr) {
  const message = `Halo Pemilik Toko ${storeName}, kami dari Admin TemanUsaha menginfokan bahwa masa sewa aplikasi Anda aktif s/d ${expiryStr}.\n\nAgar pencatatan kasir dan pembukuan toko tetap lancar tanpa terhenti, silakan lakukan perpanjangan sewa aplikasi. Terima kasih! 🙏`;
  const url = `https://api.whatsapp.com/send?phone=${waNumber}&text=${encodeURIComponent(message)}`;
  window.open(url, '_blank');
}

function adminGenerateStorePin(storeId, storeName, waNumber) {
  const days = 30;
  const pinCode = 'TU-' + Math.floor(1000 + Math.random() * 9000) + '-1BLN';

  const newPinObj = {
    pin: pinCode,
    days: days,
    plan: '1_month',
    planName: 'Paket Standar (1 Bulan)',
    targetStore: storeName,
    targetPhone: waNumber,
    notes: 'PIN Khusus dari Super Admin',
    createdAt: new Date().toISOString(),
    isUsed: false,
    usedBy: null,
    usedAt: null
  };

  let pins = [];
  try {
    const raw = localStorage.getItem('temanusaha_license_pins');
    if (raw) pins = JSON.parse(raw);
  } catch (e) {
    pins = [];
  }

  pins.unshift(newPinObj);
  localStorage.setItem('temanusaha_license_pins', JSON.stringify(pins));

  const text = `Halo ${storeName}, ini PIN Aktivasi Sewa 1 Bulan TemanUsaha Anda:\n\n🔑 PIN: *${pinCode}*\n\nCara pakai: Buka aplikasi TemanUsaha > Menu Perpanjang Sewa > Masukkan PIN di kotak aktivasi. Masa sewa otomatis bertambah 30 hari. Terima kasih!`;
  
  if (confirm(`PIN Berhasil Dibuat: ${pinCode}\n\nIngin langsung mengirimkan PIN ini ke WhatsApp ${storeName}?`)) {
    const url = `https://api.whatsapp.com/send?phone=${waNumber}&text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  } else if (navigator.clipboard) {
    navigator.clipboard.writeText(pinCode).then(() => {
      alert(`PIN ${pinCode} telah disalin ke clipboard!`);
    });
  }
}

function adminSwitchToStore(storeId) {
  const accounts = getRegisteredAccounts();
  const acc = accounts.find(a => a.storeId === storeId);
  if (!acc) return;

  if (confirm(`Beralih ke Toko "${acc.storeName}" di layar kasir?`)) {
    loadStoreData(acc);
    syncStoreUrl(acc);
    saveState();
    closeSuperAdminModal();
    renderAll();
    alert(`Sekarang menampilkan data & produk Toko "${acc.storeName}" (${acc.businessType || 'Usaha UMKM'}).`);
  }
}

function adminDeleteStore(storeId) {
  if (confirm('Apakah Anda yakin ingin menghapus toko member ini?')) {
    let accounts = getRegisteredAccounts();
    accounts = accounts.filter(a => a.storeId !== storeId);
    saveRegisteredAccounts(accounts);
    refreshAdminMemberList();
    alert('Toko member berhasil dihapus dari sistem.');
  }
}

// ==================== GENERATOR & REDEEM PIN LISENSI ====================
function adminCreateNewPin() {
  const planVal = document.getElementById('gen-pin-plan')?.value || '1_month';
  const target = document.getElementById('gen-pin-target')?.value.trim() || 'Umum';
  const notes = document.getElementById('gen-pin-notes')?.value.trim() || 'Diterbitkan Super Admin';

  let days = 30;
  let planSuffix = '1BLN';
  let planName = 'Paket Standar (1 Bulan)';

  if (planVal === '6_months') {
    days = 180;
    planSuffix = '6BLN';
    planName = 'Paket Hemat (6 Bulan)';
  } else if (planVal === '12_months') {
    days = 365;
    planSuffix = '1THN';
    planName = 'Paket Eksklusif (1 Tahun)';
  }

  const random4 = Math.floor(1000 + Math.random() * 9000);
  const pinCode = `TU-${random4}-${planSuffix}`;

  const pinObj = {
    pin: pinCode,
    days: days,
    plan: planVal,
    planName: planName,
    targetStore: target,
    targetPhone: target,
    notes: notes,
    createdAt: new Date().toISOString(),
    isUsed: false,
    usedBy: null,
    usedAt: null
  };

  let pins = [];
  try {
    const raw = localStorage.getItem('temanusaha_license_pins');
    if (raw) pins = JSON.parse(raw);
  } catch (e) {
    pins = [];
  }

  pins.unshift(pinObj);
  localStorage.setItem('temanusaha_license_pins', JSON.stringify(pins));

  // Reset form
  if (document.getElementById('gen-pin-target')) document.getElementById('gen-pin-target').value = '';
  if (document.getElementById('gen-pin-notes')) document.getElementById('gen-pin-notes').value = '';

  renderAdminPinList();
  alert(`✨ PIN Lisensi Berhasil Diterbitkan:\n\n${pinCode}\nDurasi: ${planName}\nTarget: ${target}`);
}

function renderAdminPinList() {
  const container = document.getElementById('admin-pin-container');
  const countEl = document.getElementById('admin-pin-count');
  if (!container) return;

  let pins = [];
  try {
    const raw = localStorage.getItem('temanusaha_license_pins');
    if (raw) pins = JSON.parse(raw);
  } catch (e) {
    pins = [];
  }

  if (countEl) countEl.innerText = `${pins.length} PIN Tercatat`;

  if (pins.length === 0) {
    container.innerHTML = `
      <div class="p-6 text-center bg-white rounded-xl border border-slate-200 text-slate-400">
        Belum ada PIN yang diterbitkan. Silakan buat PIN baru di form atas.
      </div>
    `;
    return;
  }

  container.innerHTML = pins.map(p => {
    return `
      <div class="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div class="space-y-1">
          <div class="flex items-center space-x-2">
            <span class="font-mono font-extrabold text-sm text-slate-900 bg-slate-100 px-2.5 py-0.5 rounded-lg border border-slate-200">${p.pin}</span>
            <span class="text-xs font-bold ${p.isUsed ? 'bg-slate-100 text-slate-500' : 'bg-emerald-100 text-emerald-800'} px-2 py-0.5 rounded-full">
              ${p.isUsed ? `✓ Sudah Dipakai (${p.usedBy || 'Member'})` : '🟢 Belum Digunakan'}
            </span>
          </div>
          <div class="text-[11px] text-slate-500">
            <strong>${p.planName}</strong> • Target: <span class="font-semibold text-slate-700">${p.targetStore || 'Umum'}</span> • ${p.notes || ''}
          </div>
        </div>

        <div class="flex items-center space-x-2 w-full sm:w-auto">
          <button onclick="adminCopyPin('${p.pin}')" class="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 font-bold text-xs flex items-center space-x-1">
            <span>📋</span>
            <span>Salin</span>
          </button>
          ${!p.isUsed ? `
            <button onclick="adminSendPinWhatsApp('${p.pin}', '${p.planName}', '${p.targetPhone || ''}')" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center space-x-1 shadow-sm">
              <span>📲</span>
              <span>Kirim WA</span>
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

function adminCopyPin(pinCode) {
  if (navigator.clipboard) {
    navigator.clipboard.writeText(pinCode).then(() => {
      alert(`PIN ${pinCode} berhasil disalin ke clipboard!`);
    });
  } else {
    alert(`PIN: ${pinCode}`);
  }
}

function adminSendPinWhatsApp(pinCode, planName, targetPhone) {
  const cleanPhone = (targetPhone || '').replace(/[^0-9]/g, '');
  const wa = cleanPhone.startsWith('0') ? '62' + cleanPhone.slice(1) : (cleanPhone || '6282299777924');
  const message = `Halo, ini PIN Aktivasi Sewa Aplikasi TemanUsaha Anda:\n\n🔑 PIN: *${pinCode}*\n• Paket: ${planName}\n\nSilakan buka aplikasi TemanUsaha > Menu Perpanjang Sewa > Masukkan PIN di kolom aktivasi untuk menambah masa aktif sewa Anda. Terima kasih! 🙏`;
  const url = `https://api.whatsapp.com/send?phone=${wa}&text=${encodeURIComponent(message)}`;
  window.open(url, '_blank');
}

function redeemActivationPin() {
  const inputEl = document.getElementById('input-activation-pin');
  if (!inputEl) return;
  const enteredPin = inputEl.value.trim().toUpperCase();

  if (!enteredPin) {
    alert('Silakan ketikkan kode PIN Lisensi terlebih dahulu!');
    return;
  }

  let pins = [];
  try {
    const raw = localStorage.getItem('temanusaha_license_pins');
    if (raw) pins = JSON.parse(raw);
  } catch (e) {
    pins = [];
  }

  const pinIndex = pins.findIndex(p => p.pin.toUpperCase() === enteredPin);

  if (pinIndex === -1) {
    alert('❌ PIN Lisensi tidak ditemukan atau salah ketik!\n\nPastikan format PIN benar (contoh: TU-8224-1BLN) atau hubungi Super Admin di WhatsApp 082299777924.');
    return;
  }

  const pinObj = pins[pinIndex];

  if (pinObj.isUsed) {
    alert(`❌ PIN Lisensi ini sudah pernah digunakan sebelumnya pada ${new Date(pinObj.usedAt).toLocaleString('id-ID')}.\n\nHubungi Super Admin jika membutuhkan lisensi baru.`);
    return;
  }

  // Aktifkan lisensi
  const days = pinObj.days || 30;
  const now = Date.now();
  let baseTime = state.subscription.expiresAt ? new Date(state.subscription.expiresAt).getTime() : now;
  if (baseTime < now) baseTime = now; // Jika sudah kadaluarsa, hitung dari sekarang

  const newExpiresAt = new Date(baseTime + days * 24 * 60 * 60 * 1000).toISOString();

  state.subscription.expiresAt = newExpiresAt;
  state.subscription.status = 'active';
  state.subscription.plan = pinObj.plan || 'active';

  // Tandai PIN sudah dipakai
  pinObj.isUsed = true;
  pinObj.usedBy = state.storeProfile.name;
  pinObj.usedAt = new Date().toISOString();
  pins[pinIndex] = pinObj;
  localStorage.setItem('temanusaha_license_pins', JSON.stringify(pins));

  // Simpan state
  saveState();
  inputEl.value = '';
  renderAll();

  const formattedDate = new Date(newExpiresAt).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });

  alert(`🎉 SELAMAT! PIN LISENSI BERHASIL DIAKTIFKAN!\n\nMasa sewa Toko "${state.storeProfile.name}" bertambah +${days} hari.\nAktif sampai: ${formattedDate}`);
}

// Export fungsi global ke window agar dapat dipanggil dari HTML onclick / onchange
let cashModalMode = 'initial';

function getCashFlowBreakdown() {
  let cashSales = 0;
  let totalOps = 0;
  let totalStock = 0;
  let totalDraw = 0;
  (state.transactions || []).forEach(t => {
    if (t.type === 'sale' && t.paymentMethod === 'cash') cashSales += Number(t.totalAmount) || 0;
    else if (t.type === 'expense_ops') totalOps += Number(t.totalAmount) || 0;
    else if (t.type === 'expense_stock') totalStock += Number(t.totalAmount) || 0;
    else if (t.type === 'personal_draw') totalDraw += Number(t.totalAmount) || 0;
  });
  return {
    cashSales,
    totalOps,
    totalStock,
    totalDraw,
    netFlow: cashSales - totalOps - totalStock - totalDraw
  };
}

function getNetCashFlowFromTransactions() {
  return getCashFlowBreakdown().netFlow;
}

function setCashModalMode(mode) {
  cashModalMode = mode === 'actual' ? 'actual' : 'initial';
  const btnInit = document.getElementById('cash-mode-initial');
  const btnActual = document.getElementById('cash-mode-actual');
  const labelEl = document.getElementById('cash-modal-input-label');
  const inputEl = document.getElementById('cash-modal-target-input');
  const quickWrap = document.getElementById('cash-quick-buttons');

  const flow = getCashFlowBreakdown();
  const currentCash = (Number(state.initialCash) || 0) + flow.netFlow;

  if (btnInit && btnActual) {
    if (cashModalMode === 'initial') {
      btnInit.className = 'py-2 rounded-lg bg-white text-emerald-700 shadow-sm transition-all';
      btnActual.className = 'py-2 rounded-lg text-slate-600 hover:text-slate-900 transition-all';
    } else {
      btnActual.className = 'py-2 rounded-lg bg-white text-emerald-700 shadow-sm transition-all';
      btnInit.className = 'py-2 rounded-lg text-slate-600 hover:text-slate-900 transition-all';
    }
  }

  if (labelEl) {
    labelEl.innerText = cashModalMode === 'initial'
      ? 'Masukkan Modal Awal Anda (Rp):'
      : 'Uang Tunai Asli di Laci Sekarang (Rp):';
  }
  if (inputEl) {
    inputEl.value = cashModalMode === 'initial'
      ? Math.max(0, Math.round(Number(state.initialCash) || 0))
      : Math.max(0, Math.round(currentCash));
  }
  if (quickWrap) {
    if (cashModalMode === 'initial') {
      quickWrap.innerHTML = [
        [0, 'Rp 0'],
        [1000000, 'Rp 1 Jt'],
        [5000000, 'Rp 5 Jt'],
        [10000000, 'Rp 10 Jt'],
        [15000000, 'Rp 15 Jt'],
        [20000000, 'Rp 20 Jt']
      ].map(([v, lbl]) => `<button type="button" onclick="setCashQuickAmount(${v})" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold">${lbl}</button>`).join('');
    } else {
      quickWrap.innerHTML = [
        [0, 'Rp 0'],
        [100000, 'Rp 100rb'],
        [500000, 'Rp 500rb'],
        [1000000, 'Rp 1 Jt'],
        [2000000, 'Rp 2 Jt'],
        [5000000, 'Rp 5 Jt']
      ].map(([v, lbl]) => `<button type="button" onclick="setCashQuickAmount(${v})" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold">${lbl}</button>`).join('');
    }
  }
  previewCashAdjustment();
}

function openCashModal(mode) {
  const modal = document.getElementById('modal-edit-cash');
  if (!modal) return;
  const flow = getCashFlowBreakdown();
  const currentCash = (Number(state.initialCash) || 0) + flow.netFlow;

  const initEl = document.getElementById('cash-modal-initial');
  const stockEl = document.getElementById('cash-modal-stock');
  const opsEl = document.getElementById('cash-modal-ops');
  const drawEl = document.getElementById('cash-modal-draw');
  const salesEl = document.getElementById('cash-modal-sales');
  const currEl = document.getElementById('cash-modal-current');

  if (initEl) initEl.innerText = formatRupiah(state.initialCash || 0);
  if (stockEl) stockEl.innerText = formatRupiah(flow.totalStock);
  if (opsEl) opsEl.innerText = formatRupiah(flow.totalOps);
  if (drawEl) drawEl.innerText = formatRupiah(flow.totalDraw);
  if (salesEl) salesEl.innerText = formatRupiah(flow.cashSales);
  if (currEl) currEl.innerText = formatRupiah(currentCash);

  setCashModalMode(mode || 'initial');
  modal.classList.remove('hidden');
}

function closeCashModal() {
  const modal = document.getElementById('modal-edit-cash');
  if (modal) modal.classList.add('hidden');
}

function setCashQuickAmount(val) {
  const inputEl = document.getElementById('cash-modal-target-input');
  if (inputEl) {
    inputEl.value = Number(val) || 0;
    previewCashAdjustment();
  }
}

function previewCashAdjustment() {
  const inputEl = document.getElementById('cash-modal-target-input');
  const previewEl = document.getElementById('cash-modal-preview');
  if (!inputEl || !previewEl) return;
  const val = parseInt(inputEl.value, 10);
  const flow = getCashFlowBreakdown();
  if (Number.isNaN(val) || val < 0) {
    previewEl.innerText = 'Masukkan nominal 0 atau lebih.';
    return;
  }
  if (cashModalMode === 'initial') {
    const sisaKas = val + flow.netFlow;
    previewEl.innerText = `Modal Awal: ${formatRupiah(val)} − Belanja (${formatRupiah(flow.totalStock)}) − Pengeluaran (${formatRupiah(flow.totalOps)}) − Prive (${formatRupiah(flow.totalDraw)}) + Penjualan Tunai (${formatRupiah(flow.cashSales)}) = Sisa Kas di Laci ${formatRupiah(sisaKas)}.`;
  } else {
    const newInitial = val - flow.netFlow;
    previewEl.innerText = `Kas di Laci diset menjadi ${formatRupiah(val)}. Modal Awal otomatis disesuaikan ke ${formatRupiah(newInitial)} tanpa menghapus riwayat transaksi.`;
  }
}

function saveCashDrawerSettings() {
  const inputEl = document.getElementById('cash-modal-target-input');
  if (!inputEl) return;
  const val = parseInt(inputEl.value, 10);
  if (Number.isNaN(val) || val < 0) {
    alert('Masukkan nominal yang valid (0 atau lebih).');
    return;
  }
  const flow = getCashFlowBreakdown();
  if (cashModalMode === 'initial') {
    state.initialCash = val;
    saveState();
    renderAll();
    closeCashModal();
    alert(`Modal Awal disimpan: ${formatRupiah(val)}. Sisa Kas di Laci sekarang: ${formatRupiah(val + flow.netFlow)}.`);
  } else {
    state.initialCash = val - flow.netFlow;
    saveState();
    renderAll();
    closeCashModal();
    alert(`Uang Kas di Laci berhasil disesuaikan menjadi ${formatRupiah(val)}.`);
  }
}

window.setDashboardTxFilter = setDashboardTxFilter;
window.openEditTransactionModal = openEditTransactionModal;
window.closeEditTxModal = closeEditTxModal;
window.updateEditTxItem = updateEditTxItem;
window.removeEditTxItem = removeEditTxItem;
window.saveEditedTransaction = saveEditedTransaction;
window.deleteTransactionFromModal = deleteTransactionFromModal;
window.setCashModalMode = setCashModalMode;
window.openCashModal = openCashModal;
window.closeCashModal = closeCashModal;
window.setCashQuickAmount = setCashQuickAmount;
window.previewCashAdjustment = previewCashAdjustment;
window.saveCashDrawerSettings = saveCashDrawerSettings;
window.handleStoreLogoUpload = handleStoreLogoUpload;
window.renderLogoElement = renderLogoElement;
window.getDemoDataForBusinessType = getDemoDataForBusinessType;
window.selectStoreLogo = selectStoreLogo;
window.handleRegisterSubmit = handleRegisterSubmit;
window.loadStoreData = loadStoreData;
window.isSuperAdmin = isSuperAdmin;
window.confirmPaymentWhatsApp = confirmPaymentWhatsApp;
window.contactAdminWhatsApp = contactAdminWhatsApp;
window.updateSubscriptionUI = updateSubscriptionUI;
window.adminSwitchToStore = adminSwitchToStore;
window.state = state;

// Jalankan aplikasi saat dokumen siap
window.addEventListener('DOMContentLoaded', () => {
  initApp();
});
