/* ShieldShe Protector - app.js */

const SUPABASE_URL = "https://gngbalmgyxuihqhwdwlz.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_CG23vgMDOEBAQe2xQp5BbA_3xOw1fuS";

const $ = id => document.getElementById(id);
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

let currentPosition = null;
let map = null, userMarker = null, placeLayer = null;
let installPrompt = null, toastTimer = null;
let signedInUser = null;
let shareId = null, shareToken = null, shareLink = null, watchId = null;

/* ---------- helpers ---------- */
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3600);
}
function safeText(s) {
  return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function smsLink(message, phone) {
  const isApple = /iPad|iPhone|iPod/.test(navigator.userAgent);
  return `sms:${phone || ""}${isApple ? "&" : "?"}body=${encodeURIComponent(message)}`;
}
function getLocationLine() {
  return currentPosition
    ? `My live location: https://maps.google.com/?q=${currentPosition.lat},${currentPosition.lon}`
    : "I could not share my location yet.";
}

/* ---------- location ---------- */
function requestLocation() {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("This browser does not support location."));
    navigator.geolocation.getCurrentPosition(pos => {
      currentPosition = { lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy };
      $("locationStatus").textContent = `Location available · approx. ${Math.round(pos.coords.accuracy)} m accuracy`;
      $("statusDot").style.background = "#2e9e6b";
      if (map) showUserOnMap();
      resolve(currentPosition);
    }, err => {
      const messages = {1:"Location permission was denied.",2:"Your location is unavailable.",3:"Location request timed out."};
      reject(new Error(messages[err.code] || "Could not get location."));
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}
function ensureMap(lat = 17.385, lon = 78.4867) {
  if (!window.L) { toast("Map library could not load. Check your internet connection."); return; }
  if (!map) {
    map = L.map("map").setView([lat, lon], 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    placeLayer = L.layerGroup().addTo(map);
  } else map.setView([lat, lon], 13);
}
function showUserOnMap() {
  if (!currentPosition || !map) return;
  if (userMarker) userMarker.remove();
  userMarker = L.circleMarker([currentPosition.lat, currentPosition.lon], {radius:9,color:"#fff",weight:3,fillColor:"#8d2869",fillOpacity:1})
    .addTo(map).bindPopup("Your device location");
  map.setView([currentPosition.lat, currentPosition.lon], 14);
}

/* ---------- nearby help ---------- */
async function findNearbyHelp() {
  const btn = $("findHelpBtn");
  btn.disabled = true; btn.textContent = "Searching…";
  try {
    const p = await requestLocation();
    ensureMap(p.lat, p.lon); showUserOnMap();
    const query = `[out:json][timeout:20];(node(around:5000,${p.lat},${p.lon})[amenity~"^(police|hospital|clinic|doctors|fire_station)$"];way(around:5000,${p.lat},${p.lon})[amenity~"^(police|hospital|clinic|doctors|fire_station)$"];relation(around:5000,${p.lat},${p.lon})[amenity~"^(police|hospital|clinic|doctors|fire_station)$"];);out center tags;`;
    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: {"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8"},
      body: "data=" + encodeURIComponent(query)
    });
    if (!res.ok) throw new Error("Nearby place service is temporarily unavailable.");
    const data = await res.json();
    placeLayer.clearLayers();
    const items = (data.elements || []).map(e => {
      const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
      if (typeof lat !== "number" || typeof lon !== "number") return null;
      const tags = e.tags || {};
      const type = tags.amenity || "public facility";
      const name = tags.name || ({police:"Police station",hospital:"Hospital",clinic:"Clinic",doctors:"Medical practice",fire_station:"Fire station"}[type] || "Public facility");
      return { lat, lon, type, name, address: [tags["addr:street"], tags["addr:city"]].filter(Boolean).join(", ") };
    }).filter(Boolean).slice(0, 30);
    const placesBox = $("placesList");
    if (!items.length) {
      placesBox.innerHTML = '<p class="muted">No mapped facilities were found within 5 km. Try Google Maps or call 112 if urgent.</p>';
      toast("No mapped facilities found nearby.");
      return;
    }
    items.forEach(it => L.marker([it.lat, it.lon]).addTo(placeLayer).bindPopup(`<strong>${safeText(it.name)}</strong><br>${safeText(it.type)}`));
    map.fitBounds(L.latLngBounds(items.map(x => [x.lat, x.lon]).concat([[p.lat, p.lon]])).pad(.15));
    placesBox.innerHTML = items.map(it => `<div class="place-card"><strong>${safeText(it.name)}</strong><span class="muted">${safeText(it.type)}${it.address ? " · " + safeText(it.address) : ""}</span><br><a target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${it.lat},${it.lon}">Directions ↗</a></div>`).join("");
    toast(`Found ${items.length} facilities nearby. Verify details before relying on them.`);
  } catch (e) {
    toast(e.message || "Could not search nearby facilities.");
  } finally {
    btn.disabled = false; btn.textContent = "Find nearby help";
  }
}

/* ---------- contacts (account when signed in, device otherwise) ---------- */
function getLocalContacts() {
  try { return JSON.parse(localStorage.getItem("shieldshe_contacts") || "[]"); } catch { return []; }
}
function setLocalContacts(list) {
  localStorage.setItem("shieldshe_contacts", JSON.stringify(list));
}
async function loadContacts() {
  if (!signedInUser) return renderContacts();
  const { data, error } = await supabaseClient
    .from("emergency_contacts")
    .select("id, contact_name, phone_number")
    .order("created_at", { ascending: true });
  if (error) { toast("Could not load your contacts."); return renderContacts(); }
  renderContacts(data.map(c => ({ id: c.id, name: c.contact_name, phone: c.phone_number })));
}
function renderContacts(list) {
  const contacts = list || (signedInUser ? [] : getLocalContacts());
  const box = $("contactsList");
  $("contactsStoreNote").textContent = signedInUser ? "Synced to your account" : "Saved on this device";
  if (!contacts.length) {
    box.innerHTML = '<p class="muted">No contacts yet. Add someone you trust, so SOS and check-ins have somewhere to go.</p>';
    return;
  }
  box.innerHTML = contacts.map((c, i) =>
    `<div class="contact-row"><div><strong>${safeText(c.name)}</strong><small>${safeText(c.phone)}</small></div><button class="remove-contact" data-remove="${i}" type="button">Remove</button></div>`).join("");
  box.querySelectorAll("[data-remove]").forEach(btn => btn.addEventListener("click", async () => {
    const c = contacts[Number(btn.dataset.remove)];
    if (signedInUser && c.id) {
      const { error } = await supabaseClient.from("emergency_contacts").delete().eq("id", c.id).eq("user_id", signedInUser.id);
      if (error) { toast("Could not remove that contact."); return; }
    } else {
      const updated = getLocalContacts(); updated.splice(Number(btn.dataset.remove), 1); setLocalContacts(updated);
    }
    toast("Contact removed.");
    loadContacts();
  }));
}
$("contactForm").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("contactName").value.trim(), phone = $("contactPhone").value.trim();
  if (!name || !phone) return;
  if (!signedInUser) {
    const list = getLocalContacts();
    if (list.length >= 10) { toast("You can save up to 10 contacts on this device. Sign in to sync more."); return; }
    list.push({ name, phone });
    setLocalContacts(list);
    $("contactForm").reset();
    renderContacts();
    toast("Saved on this device. Sign in to sync contacts across devices.");
    return;
  }
  const { error } = await supabaseClient.from("emergency_contacts").insert({
    user_id: signedInUser.id, contact_name: name, phone_number: phone
  });
  if (error) { toast("Could not save that contact."); return; }
  $("contactForm").reset();
  toast("Contact saved to your account.");
  loadContacts();
});

/* ---------- optional sign-in ---------- */
function openAuth() {
  $("authOverlay").classList.remove("hidden");
  $("authMessage").textContent = "";
}
function closeAuth() { $("authOverlay").classList.add("hidden"); }
function setAuthMode(mode) {
  $("authSubmit").textContent = mode === "login" ? "Sign in" : "Create account";
  $("authToggle").textContent = mode === "login" ? "Create an account" : "I already have an account";
  $("authTitle").textContent = mode === "login" ? "Welcome back" : "Create your account";
  $("authPassword").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("authForm").dataset.mode = mode;
}
$("accountBtn").addEventListener("click", async () => {
  if (signedInUser) {
    await supabaseClient.auth.signOut();
    return;
  }
  setAuthMode("login");
  openAuth();
});
$("authClose").addEventListener("click", closeAuth);
$("authToggle").addEventListener("click", () => setAuthMode($("authForm").dataset.mode === "login" ? "signup" : "login"));
$("authOverlay").addEventListener("click", e => { if (e.target === $("authOverlay")) closeAuth(); });
$("authForm").addEventListener("submit", async e => {
  e.preventDefault();
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;
  const mode = $("authForm").dataset.mode;
  $("authSubmit").disabled = true;
  $("authMessage").textContent = "Please wait…";
  try {
    const result = mode === "login"
      ? await supabaseClient.auth.signInWithPassword({ email, password })
      : await supabaseClient.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin + window.location.pathname } });
    if (result.error) throw result.error;
    if (mode === "signup" && !result.data.session) {
      $("authMessage").textContent = "Check your email to confirm your account, then sign in.";
      return;
    }
    closeAuth();
  } catch (error) {
    $("authMessage").textContent = error.message || "Authentication failed.";
  } finally {
    $("authSubmit").disabled = false;
  }
});
$("authReset").addEventListener("click", async () => {
  const email = $("authEmail").value.trim();
  if (!email) { $("authMessage").textContent = "Enter your email address first."; return; }
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + window.location.pathname });
  $("authMessage").textContent = error ? (error.message || "Could not request a reset.") : "If that account exists, reset instructions are on the way.";
});
async function applySession(user) {
  const prev = signedInUser;
  signedInUser = user || null;
  $("accountBtn").textContent = signedInUser ? "Sign out" : "Sign in";
  if (signedInUser) closeAuth();
  if (signedInUser !== prev) loadContacts();
}
supabaseClient.auth.onAuthStateChange((event, session) => {
  applySession(session?.user || null);
  if (!session?.user && shareId) stopSharing(true);
});
applySession((await supabaseClient.auth.getSession()).data.session?.user || null);

/* ---------- SOS ---------- */
async function firstContact() {
  if (signedInUser) {
    const { data, error } = await supabaseClient
      .from("emergency_contacts")
      .select("contact_name, phone_number")
      .order("created_at", { ascending: true })
      .limit(1);
    if (!error && data?.length) return { name: data[0].contact_name, phone: data[0].phone_number };
    return null;
  }
  return getLocalContacts()[0] || null;
}
async function prepareSOS() {
  const button = $("sosBtn");
  if (button) button.disabled = true;
  try {
    if (!currentPosition) {
      try { await requestLocation(); }
      catch (e) { toast(e.message + " Your SOS can still be prepared without location."); }
    }
    const message = `SOS — I may need help. Please contact me and check on me. ${getLocationLine()}`;
    const contact = await firstContact();
    if (navigator.share) {
      try { await navigator.share({ title: "ShieldShe SOS", text: message }); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    if (contact) {
      if (confirm(`Prepare an SOS SMS for ${contact.name} (${contact.phone})? Review the message and send it yourself.`)) {
        window.location.href = smsLink(message, contact.phone);
      }
      return;
    }
    if (confirm("No trusted contacts are saved yet. Open a message with your SOS text? You choose the recipient and send it yourself.")) {
      window.location.href = smsLink(message, "");
    }
  } catch (e) {
    toast("Could not prepare the SOS message. Please try again.");
  } finally {
    if (button) button.disabled = false;
  }
}

/* ---------- fake call ---------- */
function playFakeCall() {
  const contact = signedInUser ? null : getLocalContacts()[0];
  const caller = contact?.name || "Mum";
  $("callerName").textContent = `${caller} is calling…`;
  $("callOverlay").classList.remove("hidden");
  $("callSubtitle").textContent = "Incoming call simulation";
  if ("speechSynthesis" in window) {
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(
      `Hello, it's ${caller}. Where are you? I'm waiting for you. Call me back when you can. Is everything okay? I can stay on the phone with you.`
    );
    utterance.lang = "en-IN"; utterance.rate = 0.92; utterance.pitch = 1.03;
    utterance.onstart = () => $("callSubtitle").textContent = "Speaking… this is a simulated call.";
    utterance.onerror = () => $("callSubtitle").textContent = "Your browser could not play the voice. Try another browser.";
    speechSynthesis.speak(utterance);
  } else $("callSubtitle").textContent = "Voice playback is not supported by this browser.";
}
function endFakeCall() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  $("callOverlay").classList.add("hidden");
}

/* ---------- risk notes ---------- */
function updateRisk() {
  const advice = {
    low: { title: "Low risk", text: "Stay aware of your surroundings and keep your phone charged. Share your plan if useful." },
    moderate: { title: "Moderate risk", text: "Consider moving toward a well-lit, populated place, calling someone you trust, and sharing your trip. If uncertain, choose a staffed public facility." },
    high: { title: "High risk", text: "Prioritise getting to a populated, staffed place if you can do so safely. Contact a trusted person or local emergency services. In India, call 112 for immediate danger." }
  }[$("riskLevel").value];
  const box = $("riskAdvice");
  box.className = `risk-advice ${$("riskLevel").value}`;
  box.innerHTML = `<strong>${advice.title}</strong><p>${advice.text}</p>`;
}

/* ---------- live location sharing ---------- */
async function startSharing() {
  const startButton = $("ssSecureStart");
  startButton.disabled = true;
  const status = m => $("ssSecureStatus").textContent = m;
  try {
    if (!signedInUser) {
      setAuthMode("login");
      openAuth();
      $("authMessage").textContent = "Sign in to share your live location.";
      return;
    }
    status("Requesting location permission…");
    const position = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
    const { data, error } = await supabaseClient.functions.invoke("create-location-share", {
      body: { latitude: position.coords.latitude, longitude: position.coords.longitude, durationMinutes: 30 }
    });
    if (error || !data?.success || !data?.id || !data?.token) {
      throw new Error(data?.error || error?.message || "Could not create location share.");
    }
    shareId = data.id; shareToken = data.token;
    shareLink = window.location.origin + window.location.pathname.replace(/[^/]*$/, "") + "location.html?token=" + encodeURIComponent(shareToken);
    currentPosition = { lat: position.coords.latitude, lon: position.coords.longitude, accuracy: position.coords.accuracy };
    await updatePosition(position);
    watchId = navigator.geolocation.watchPosition(async pos => {
      try { await updatePosition(pos); status("Live sharing active. Expires after 30 minutes."); }
      catch (e) { status(e.message || "Location update failed."); }
    }, err => status("Location updates unavailable: " + err.message),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    const link = $("ssSecureLink");
    link.href = shareLink; link.hidden = false;
    $("ssSecureStop").disabled = false;
    $("ssSecureSMS").disabled = false;
    status("Live location sharing started. Stop it anytime.");
  } catch (error) {
    status(error.message || "Could not start location sharing.");
  } finally {
    startButton.disabled = false;
  }
}
async function updatePosition(position) {
  const { data, error } = await supabaseClient.functions.invoke("update-live-location", {
    body: { shareId, latitude: position.coords.latitude, longitude: position.coords.longitude }
  });
  if (error || !data?.success) throw new Error(data?.error || error?.message || "Location update failed.");
}
async function stopSharing(silent) {
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  try {
    if (shareId) {
      const { data, error } = await supabaseClient.functions.invoke("stop-location-share", { body: { shareId } });
      if (error || !data?.success) throw new Error("Server could not confirm sharing stopped.");
    }
    if (!silent) $("ssSecureStatus").textContent = "Location sharing stopped.";
  } catch (error) {
    if (!silent) $("ssSecureStatus").textContent = error.message;
  }
  shareId = null; shareToken = null; shareLink = null;
  $("ssSecureStop").disabled = true;
  $("ssSecureSMS").disabled = true;
  $("ssSecureLink").hidden = true;
}
async function prepareShareSMS() {
  if (!shareLink) { $("ssSecureStatus").textContent = "Start live sharing first."; return; }
  const contact = await firstContact();
  const message = "ShieldShe Protector: I am sharing my live location with you for up to 30 minutes. Open this private link: " + shareLink;
  window.location.href = smsLink(message, contact?.phone || "");
  $("ssSecureStatus").textContent = "Review the recipient and message, then press Send.";
}

/* ---------- wiring ---------- */
$("sosBtn").addEventListener("click", prepareSOS);
$("fakeCallBtn").addEventListener("click", playFakeCall);
$("declineCallBtn").addEventListener("click", endFakeCall);
$("answerCallBtn").addEventListener("click", () => {
  if ("speechSynthesis" in window) speechSynthesis.resume();
  $("callSubtitle").textContent = "Call answered — simulated voice is playing.";
});
$("findHelpBtn").addEventListener("click", findNearbyHelp);
$("riskLevel").addEventListener("change", updateRisk);
$("ssSecureStart").addEventListener("click", startSharing);
$("ssSecureStop").addEventListener("click", () => stopSharing(false));
$("ssSecureSMS").addEventListener("click", prepareShareSMS);
$("navBtn").addEventListener("click", async () => {
  try {
    const p = currentPosition || await requestLocation();
    window.open(`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`, "_blank", "noopener");
  } catch (e) {
    window.open("https://www.google.com/maps", "_blank", "noopener");
    toast(e.message);
  }
});
$("checkinBtn").addEventListener("click", async () => {
  try { if (!currentPosition) await requestLocation(); } catch (e) { /* message still useful */ }
  const message = `Safety check-in: I'm checking in with you. ${getLocationLine()}`;
  const contact = await firstContact();
  if (contact) {
    if (confirm(`Prepare check-in SMS to ${contact.name}? You must send it yourself.`)) {
      window.location.href = smsLink(message, contact.phone);
      return;
    }
  }
  if (navigator.share) { try { await navigator.share({ title: "Safety check-in", text: message }); } catch (e) {} }
  else { await navigator.clipboard?.writeText(message); toast("Check-in text copied if clipboard permission is available."); }
});

/* ---------- install ---------- */
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault(); installPrompt = e;
  $("installBtn").classList.remove("hidden");
});
$("installBtn").addEventListener("click", async () => {
  if (!installPrompt) { toast("Use your browser menu and choose Add to Home Screen or Install app."); return; }
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $("installBtn").classList.add("hidden");
});

/* ---------- service worker ---------- */
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}

updateRisk();
ensureMap();
loadContacts();
