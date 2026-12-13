const DB_KEY = "findhope_demo_v1";
const CASE_STATUSES = [
  "Report Submitted",
  "Under Verification",
  "FIR Registered",
  "Investigation Started",
  "Person Found",
  "Case Closed"
];
let currentUser = null;
let loginRole = "citizen";
let policeTab = "missing";
let pendingPage = "";
let searchRequest = 0;
const $ = id => document.getElementById(id);
const readDB = () => {
  try {
    return { found: [], ...JSON.parse(localStorage.getItem(DB_KEY) || "{}") };
  } catch {
    return { found: [] };
  }
};
const saveDB = db => localStorage.setItem(DB_KEY, JSON.stringify(db));
const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
}[character]));

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 3500);
}

function showPage(name) {
  if (currentUser?.role === "police" && ["citizenDashboard", "report", "found", "register"].includes(name)) {
    showToast("This section is available only to citizen accounts.");
    name = "police";
  }
  if (currentUser?.role === "citizen" && name === "police") {
    showToast("This section is available only to police accounts.");
    name = "citizenDashboard";
  }
  document.querySelectorAll(".page").forEach(page => page.classList.remove("active"));
  const page = $(name + "Page");
  if (page) page.classList.add("active");
  document.querySelectorAll(".nav-link").forEach(button => {
    button.classList.toggle("active", button.dataset.page === name);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (name === "home") renderHome();
  if (name === "search") renderSearch();
  if (name === "police") renderPolice();
  if (name === "citizenDashboard") renderCitizenDashboard();
  if (name === "report" || name === "found") fillReporterFields();
}

function updateNav() {
  const nav = $("mainNav");
  const area = $("navActions");
  if (currentUser?.role === "police") {
    nav.innerHTML = `<button class="nav-link active" data-page="police" onclick="showPage('police')">Police Dashboard</button>`;
    area.innerHTML = `<span class="muted" style="align-self:center;font-size:12px">Officer: ${escapeHTML(currentUser.name)}</span><button class="btn btn-primary" onclick="logout()">Logout</button>`;
    return;
  }
  nav.innerHTML = `<button class="nav-link" data-page="home" onclick="showPage('home')">Home</button><button class="nav-link" data-page="search" onclick="showPage('search')">Search Reports</button><button class="nav-link" data-page="citizenDashboard" onclick="requireCitizen('citizenDashboard')">Track My Case</button><button class="nav-link" data-page="report" onclick="requireCitizen('report')">Report Missing</button><button class="nav-link" data-page="found" onclick="requireCitizen('found')">Report Found</button>`;
  if (!currentUser) {
    area.innerHTML = `<button class="btn btn-outline" onclick="showPage('login')">Login</button><button class="btn btn-primary" onclick="showPage('register')">Create account</button>`;
    return;
  }
  area.innerHTML = `<span class="muted" style="align-self:center;font-size:12px">Hi, ${escapeHTML(currentUser.name.split(" ")[0])}</span><button class="btn btn-outline" onclick="requireCitizen('citizenDashboard')">Track My Case</button><button class="btn btn-primary" onclick="logout()">Logout</button>`;
}

function setLoginRole(role) {
  loginRole = role;
  for (const [id, selected] of [
    ["citizenRoleBtn", role === "citizen"],
    ["changeCitizenRoleBtn", role === "citizen"],
    ["policeRoleBtn", role === "police"],
    ["changePoliceRoleBtn", role === "police"]
  ]) {
    $(id).classList.toggle("selected", selected);
  }
  $("loginPoliceIdWrap").classList.toggle("hidden", role !== "police");
  $("loginPoliceId").required = role === "police";
  $("changePoliceIdWrap").classList.toggle("hidden", role !== "police");
  $("changePoliceId").required = role === "police";
}

function togglePassword(inputId, button) {
  const input = $(inputId);
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  button.textContent = show ? "Hide" : "Show";
  button.setAttribute("aria-label", show ? "Hide password" : "Show password");
}

async function requestApi(url, method, payload) {
  let response;
  try {
    response = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: payload === undefined ? {} : { "Content-Type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload)
    });
  } catch {
    throw new Error("Cannot connect to FindHope. Start it with `npm start` and open http://localhost:3000.");
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The FindHope server returned an invalid response.");
  }
  if (!response.ok) {
    const error = new Error(result.error || "The request could not be completed.");
    error.status = response.status;
    throw error;
  }
  return result;
}

const apiGet = url => requestApi(url, "GET");
const apiPost = (url, payload = {}) => requestApi(url, "POST", payload);

function requireCitizen(page) {
  if (!currentUser) {
    pendingPage = page;
    showToast("Please sign in as a citizen to continue.");
    showPage("login");
    setLoginRole("citizen");
    return;
  }
  if (currentUser.role !== "citizen") {
    showToast("This action is for citizen accounts.");
    return;
  }
  showPage(page);
}

function fillReporterFields() {
  if (!currentUser || currentUser.role !== "citizen") return;
  if ($("mReporter")) $("mReporter").value = currentUser.name;
  if ($("mPhone")) $("mPhone").value = currentUser.phone;
  if ($("mEmail")) $("mEmail").value = currentUser.email;
  if ($("fPhone")) $("fPhone").value = currentUser.phone;
}

async function logout() {
  try {
    await apiPost("/api/logout");
    currentUser = null;
    pendingPage = "";
    $("loginPassword").value = "";
    setLoginRole("citizen");
    updateNav();
    showToast("You have signed out.");
    showPage("home");
  } catch (error) {
    showToast(error.message);
  }
}

function signIn(user) {
  $("loginPassword").value = "";
  currentUser = user;
  updateNav();
  showToast("Signed in successfully.");
  const destination = pendingPage || (user.role === "police" ? "police" : "citizenDashboard");
  pendingPage = "";
  showPage(destination);
}

$("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const email = $("loginEmail").value.trim().toLowerCase();
    const password = $("loginPassword").value;
    const result = loginRole === "police"
      ? await apiPost("/api/police/login", {
        email,
        policeId: $("loginPoliceId").value.trim().toUpperCase(),
        password
      })
      : await apiPost("/api/citizens/login", { email, password });
    signIn(result.user);
  } catch (error) {
    showToast(error.message || "Unable to verify your login. Please try again.");
  }
});

$("registerForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!$("registerForm").reportValidity()) return;
  try {
    const result = await apiPost("/api/citizens/register", {
      name: $("regName").value.trim(),
      email: $("regEmail").value.trim().toLowerCase(),
      phone: $("regPhone").value.trim().replace(/[\s()-]/g, ""),
      password: $("regPassword").value
    });
    $("registerForm").reset();
    $("loginEmail").value = result.user.email;
    showToast("Account created; please sign in.");
    showPage("login");
    setLoginRole("citizen");
  } catch (error) {
    showToast(error.message);
  }
});

$("changePasswordForm").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const newPassword = $("newPassword").value;
    if (newPassword !== $("confirmPassword").value) {
      showToast("New passwords do not match.");
      return;
    }
    const payload = {
      email: $("changeEmail").value.trim().toLowerCase(),
      currentPassword: $("currentPassword").value,
      newPassword
    };
    const endpoint = loginRole === "police" ? "/api/police/change-password" : "/api/citizens/change-password";
    if (loginRole === "police") payload.policeId = $("changePoliceId").value.trim().toUpperCase();
    await apiPost(endpoint, payload);
    $("changePasswordForm").reset();
    showToast("Password changed. Sign in with your new password.");
    showPage("login");
  } catch (error) {
    showToast(error.message || "Unable to change your password. Please try again.");
  }
});

function previewFile(inputId, previewId) {
  $(inputId).addEventListener("change", event => {
    const file = event.target.files[0];
    const image = $(previewId);
    if (!file) {
      image.classList.add("hidden");
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      showToast("Choose a JPEG, PNG, or WebP image.");
      event.target.value = "";
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showToast("Please choose an image smaller than 2 MB.");
      event.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      image.src = reader.result;
      image.classList.remove("hidden");
    };
    reader.onerror = () => showToast("The selected image could not be read.");
    reader.readAsDataURL(file);
  });
}

previewFile("mPhoto", "mPreview");
previewFile("fPhoto", "fPreview");

$("missingForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentUser || currentUser.role !== "citizen") {
    pendingPage = "report";
    showToast("Please sign in as a citizen.");
    showPage("login");
    setLoginRole("citizen");
    return;
  }
  const photo = $("mPreview").src;
  if (!photo || $("mPreview").classList.contains("hidden")) {
    showToast("Please upload a photograph.");
    return;
  }
  try {
    const result = await apiPost("/api/cases", {
      name: $("mName").value.trim(),
      age: $("mAge").value,
      gender: $("mGender").value,
      height: $("mHeight").value,
      weight: $("mWeight").value,
      build: $("mBuild").value,
      marks: $("mMarks").value,
      languages: $("mLanguages").value,
      photo,
      date: $("mDate").value,
      time: $("mTime").value,
      location: $("mLocation").value.trim(),
      clothing: $("mClothing").value,
      belongings: $("mBelongings").value,
      circumstances: $("mCircumstances").value,
      relation: $("mRelation").value,
      station: $("mStation").value,
      complaint: $("mComplaint").value,
      policeNotes: $("mPoliceNotes").value
    });
    event.target.reset();
    $("mPreview").classList.add("hidden");
    showToast(`Case ${result.caseId} submitted for police review.`);
    showPage("citizenDashboard");
    await showCitizenCase(result.caseId);
  } catch (error) {
    showToast(error.message);
  }
});

$("foundForm").addEventListener("submit", event => {
  event.preventDefault();
  if (!currentUser || currentUser.role !== "citizen") {
    showToast("Please sign in as a citizen.");
    showPage("login");
    setLoginRole("citizen");
    return;
  }
  const item = {
    id: Date.now(),
    age: $("fAge").value,
    gender: $("fGender").value,
    height: $("fHeight").value,
    clothing: $("fClothing").value,
    location: $("fLocation").value,
    dateTime: $("fDateTime").value,
    phone: $("fPhone").value,
    notes: $("fNotes").value,
    photo: $("fPreview").classList.contains("hidden") ? "" : $("fPreview").src,
    status: "Found information",
    submitted: new Date().toISOString(),
    type: "found"
  };
  const db = readDB();
  db.found.unshift(item);
  saveDB(db);
  event.target.reset();
  $("fPreview").classList.add("hidden");
  showToast("Found-person information saved in this demo.");
  showPage("search");
});

function reportFromCase(item) {
  return {
    id: item.caseId,
    caseId: item.caseId,
    name: item.personName,
    age: item.age,
    gender: item.gender,
    location: item.location,
    photo: item.photo,
    status: item.currentStatus,
    submitted: item.createdAt,
    type: "missing"
  };
}

function photoMarkup(item) {
  return item.photo
    ? `<img class="person-photo" src="${item.photo}" alt="Submitted report photograph">`
    : '<div class="person-photo">✦</div>';
}

function cardMarkup(item) {
  const title = item.type === "missing" ? (item.name || "Name not provided") : "Found-person information";
  const sub = item.type === "missing"
    ? `Age: ${escapeHTML(item.age || "Not known")} · ${escapeHTML(item.gender || "Not specified")}`
    : `Approx. age: ${escapeHTML(item.age || "Not known")}`;
  const statusClass = `status-${String(item.status || "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const detailsButton = item.type === "missing"
    ? `<button class="btn btn-outline" onclick="viewPublicCase('${escapeHTML(item.caseId)}')">View details</button>`
    : item.type === "closed"
      ? `<button class="btn btn-outline" onclick="viewClosedPublicCase('${escapeHTML(item.caseId)}')">View archive details</button>`
      : `<button class="btn btn-outline" onclick="viewDetail(${item.id},'found')">View details</button>`;
  return `<article class="person-card">${photoMarkup(item)}<div class="person-info"><span class="pill ${statusClass}">${escapeHTML(item.status)}</span><h3>${escapeHTML(title)}</h3><p>${sub}</p><p>⌖ ${escapeHTML(item.location || "Location not provided")}</p>${item.caseId ? `<p class="case-id-label">Case ID: ${escapeHTML(item.caseId)}</p>` : ""}<div class="card-actions">${detailsButton}</div></div></article>`;
}

async function renderHome() {
  try {
    const [{ reports }, { reports: closedReports }, db] = await Promise.all([
      apiGet("/api/public/reports"),
      apiGet("/api/public/closed-reports"),
      Promise.resolve(readDB())
    ]);
    const missingReports = reports.map(reportFromCase);
    $("statMissing").textContent = missingReports.length;
    $("statFound").textContent = db.found.length;
    $("statResolved").textContent = closedReports.length;
    const items = [...missingReports, ...db.found]
      .sort((left, right) => new Date(right.submitted) - new Date(left.submitted))
      .slice(0, 3);
    $("recentCards").innerHTML = items.length
      ? items.map(cardMarkup).join("")
      : '<div class="empty-state">No verified reports have been published yet.</div>';
    const closed = closedReports.map(item => ({ ...item, name: item.personName, status: "Recently Closed", type: "closed" }));
    $("recentClosedCards").innerHTML = closed.length
      ? closed.map(cardMarkup).join("")
      : '<div class="empty-state">No recently closed reports.</div>';
  } catch (error) {
    $("recentCards").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function renderSearch() {
  const requestNumber = ++searchRequest;
  const query = ($("searchInput").value || "").trim().toLowerCase();
  const filter = $("statusFilter").value || "all";
  try {
    const [{ reports }, { reports: closedReports }, db] = await Promise.all([
      apiGet("/api/public/reports"),
      apiGet("/api/public/closed-reports"),
      Promise.resolve(readDB())
    ]);
    if (requestNumber !== searchRequest) return;
    const searchable = [...reports.map(reportFromCase), ...db.found];
    const matches = searchable.filter(item => {
      const haystack = [item.caseId, item.name, item.location, item.status].join(" ").toLowerCase();
      return haystack.includes(query) && (filter === "all" || item.status === filter);
    });
    $("searchCards").innerHTML = matches.length
      ? matches.map(cardMarkup).join("")
      : '<div class="empty-state">No matching verified reports found.</div>';
    const closed = closedReports
      .filter(item => [item.caseId, item.personName, item.location].join(" ").toLowerCase().includes(query))
      .map(item => ({ ...item, name: item.personName, status: "Recently Closed", type: "closed" }));
    $("recentClosedSearchCards").innerHTML = closed.length
      ? closed.map(cardMarkup).join("")
      : '<div class="empty-state">No recently closed reports.</div>';
  } catch (error) {
    $("searchCards").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function viewClosedPublicCase(caseId) {
  try {
    const { reports } = await apiGet("/api/public/closed-reports");
    const item = reports.find(report => report.caseId === caseId);
    if (!item) {
      showToast("This archived report is not available.");
      return;
    }
    const fields = [
      ["Case ID", item.caseId],
      ["Person reported missing", item.personName],
      ["Age", item.age],
      ["Gender", item.gender],
      ["Last-seen area", item.location],
      ["Archive date", formatDateTime(item.closedAt)]
    ];
    $("detailContent").innerHTML = `<button class="text-btn" onclick="showPage('search')">← Back to reports</button><article class="detail-card"><span class="eyebrow">RECENTLY CLOSED REPORT · PUBLIC ARCHIVE</span><h2>${escapeHTML(item.personName || "Archived report")}</h2><p>Personal contact information, found-person details and police closure notes are not published in this archive.</p><div class="detail-grid">${fields.map(([label, value]) => `<div class="detail-field"><small>${escapeHTML(label)}</small><strong>${escapeHTML(value || "Not provided")}</strong></div>`).join("")}</div></article>`;
    showPage("detail");
  } catch (error) {
    showToast(error.message);
  }
}

async function viewPublicCase(caseId) {
  try {
    const { reports } = await apiGet("/api/public/reports");
    const item = reports.find(report => report.caseId === caseId);
    if (!item) {
      showToast("This case is not available in the public directory.");
      return;
    }
    const fields = [
      ["Case ID", item.caseId],
      ["Age", item.age],
      ["Gender", item.gender],
      ["Last-seen location", item.location],
      ["Current status", item.currentStatus],
      ["Last updated", formatDateTime(item.updatedAt)]
    ];
    $("detailContent").innerHTML = `<button class="text-btn" onclick="showPage('search')">← Back to reports</button><article class="detail-card"><span class="eyebrow">POLICE-VERIFIED MISSING-PERSON REPORT</span><h2>${escapeHTML(item.personName || "Missing person")}</h2>${item.photo ? `<img class="detail-photo" src="${item.photo}" alt="Report photo">` : ""}<div class="detail-grid">${fields.map(([label, value]) => `<div class="detail-field"><small>${escapeHTML(label)}</small><strong>${escapeHTML(value || "Not provided")}</strong></div>`).join("")}</div></article>`;
    showPage("detail");
  } catch (error) {
    showToast(error.message);
  }
}

function viewDetail(id, type) {
  const item = readDB().found.find(report => report.id === id);
  if (!item || type !== "found") return;
  const fields = [
    ["Approximate age", item.age],
    ["Gender", item.gender],
    ["Height (cm)", item.height],
    ["Clothing / appearance", item.clothing],
    ["Found at", item.location],
    ["Date and time", item.dateTime],
    ["Additional observations", item.notes],
    ["Status", item.status]
  ];
  $("detailContent").innerHTML = `<button class="text-btn" onclick="showPage('search')">← Back to reports</button><article class="detail-card"><span class="eyebrow">FOUND-PERSON INFORMATION</span><h2>Found-person report</h2>${item.photo ? `<img class="detail-photo" src="${item.photo}" alt="Report photo">` : ""}<div class="detail-grid">${fields.map(([label, value]) => `<div class="detail-field"><small>${escapeHTML(label)}</small><strong>${escapeHTML(value || "Not provided")}</strong></div>`).join("")}</div></article>`;
  showPage("detail");
}

function formatDateTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
}

function statusBadge(status) {
  const className = `status-${String(status || "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return `<span class="status-badge ${className}">${escapeHTML(status || "Unknown")}</span>`;
}

function renderCaseTimeline(caseRecord, targetId) {
  const target = $(targetId);
  target.classList.remove("hidden");
  const entries = Array.isArray(caseRecord.history) ? caseRecord.history : [];
  const statuses = targetId === "citizenCaseTimeline"
    ? CASE_STATUSES.filter(status => !["Person Found", "Case Closed"].includes(status))
    : CASE_STATUSES;
  const timeline = statuses.map(status => {
    const statusEntries = entries.filter(entry => entry.status === status);
    const state = status === caseRecord.currentStatus
      ? "current"
      : statusEntries.length
        ? "complete"
        : "pending";
    const entryMarkup = statusEntries.length
      ? statusEntries.map(entry => `<div class="timeline-update"><time>${escapeHTML(formatDateTime(entry.createdAt))}</time><p>${escapeHTML(entry.remarks || "No remarks provided.")}</p><small>Updated by ${escapeHTML(entry.actorName || entry.actorType)}${entry.policeId ? ` · ${escapeHTML(entry.policeId)}` : ""}${entry.policeStation ? ` · ${escapeHTML(entry.policeStation)}` : ""}</small></div>`).join("")
      : '<p class="timeline-pending">Pending</p>';
    return `<li class="timeline-item ${state}"><span class="timeline-marker" aria-hidden="true"></span><div class="timeline-content"><strong>${escapeHTML(status)}</strong>${entryMarkup}</div></li>`;
  }).join("");
  target.innerHTML = `<h3>${escapeHTML(caseRecord.caseId)} · ${escapeHTML(caseRecord.personName)}</h3><div class="case-timeline-heading"><div>${statusBadge(caseRecord.currentStatus)}<p>Last updated ${escapeHTML(formatDateTime(caseRecord.updatedAt))}</p>${caseRecord.assignedStation ? `<p>Assigned station: ${escapeHTML(caseRecord.assignedStation)}</p>` : ""}${caseRecord.assignedOfficer ? `<p>Assigned officer: ${escapeHTML(caseRecord.assignedOfficer.name)} (${escapeHTML(caseRecord.assignedOfficer.policeId)})</p>` : ""}</div></div><ol class="case-timeline">${timeline}</ol>`;
}

function renderPoliceCaseDetails(caseRecord) {
  renderCaseTimeline(caseRecord, "policeCaseTimeline");
  const target = $("policeCaseTimeline");
  const field = (label, value) => `<div class="detail-field"><small>${escapeHTML(label)}</small><strong>${value === "" || value === null || value === undefined ? "Not provided" : escapeHTML(value)}</strong></div>`;
  const section = (title, fields) => `<section class="case-report-section"><h4>${title}</h4><div class="detail-grid">${fields.map(([label, value]) => field(label, value)).join("")}</div></section>`;
  const details = `
    <section class="case-report-details">
      <h3>Full submitted report</h3>
      ${caseRecord.photo ? `<img class="detail-photo" src="${escapeHTML(caseRecord.photo)}" alt="Photograph submitted with the missing-person report">` : ""}
      ${section("Person's information", [
        ["Full name", caseRecord.personName],
        ["Age", caseRecord.age],
        ["Gender", caseRecord.gender],
        ["Approximate height (cm)", caseRecord.height],
        ["Approximate weight (kg)", caseRecord.weight],
        ["Build / physical appearance", caseRecord.build],
        ["Identification marks", caseRecord.identificationMarks],
        ["Languages spoken", caseRecord.languages]
      ])}
      ${section("Last-seen information", [
        ["Date last seen", caseRecord.lastSeenDate],
        ["Approximate time", caseRecord.lastSeenTime],
        ["Last-seen location / address", caseRecord.location],
        ["Clothing worn", caseRecord.clothing],
        ["Other belongings", caseRecord.belongings],
        ["Additional circumstances", caseRecord.circumstances]
      ])}
      ${section("Complainant / police information", [
        ["Complainant name", caseRecord.reporterName],
        ["Relationship to person", caseRecord.reporterRelation],
        ["Contact phone", caseRecord.reporterPhone],
        ["Contact email", caseRecord.reporterEmail],
        ["Police station contacted", caseRecord.policeStationContacted],
        ["Complaint / FIR / CSR number", caseRecord.complaintReference],
        ["Other information for police", caseRecord.policeNotes]
      ])}
    </section>`;
  target.innerHTML = `${details}${target.innerHTML}`;
  target.scrollIntoView({ behavior: "smooth", block: "start" });
}

function citizenCaseCard(caseRecord) {
  return `<article class="case-card"><div class="case-card-heading"><strong>${escapeHTML(caseRecord.caseId)}</strong>${statusBadge(caseRecord.currentStatus)}</div><h3>${escapeHTML(caseRecord.personName)}</h3><p>${escapeHTML(caseRecord.location)}</p><p class="muted">Last updated ${escapeHTML(formatDateTime(caseRecord.updatedAt))}</p><button class="btn btn-outline" onclick="showCitizenCase('${escapeHTML(caseRecord.caseId)}')">View timeline</button></article>`;
}

async function renderCitizenDashboard() {
  if (!currentUser || currentUser.role !== "citizen") return;
  try {
    const [{ cases }, { notifications }] = await Promise.all([
      apiGet("/api/cases"),
      apiGet("/api/notifications")
    ]);
    $("citizenCases").innerHTML = cases.length
      ? cases.map(citizenCaseCard).join("")
      : '<div class="empty-state">You have not submitted any missing-person cases yet.</div>';
    $("citizenNotifications").innerHTML = notifications.length
      ? `<div class="notification-heading"><h3>Case notifications</h3><button class="text-btn" onclick="markNotificationsRead()">Mark all as read</button></div>${notifications.map(notification => `<button class="notification-card ${notification.readAt ? "read" : "unread"}" onclick="showCitizenCase('${escapeHTML(notification.caseId)}')"><strong>${escapeHTML(notification.caseId)}</strong><span>${escapeHTML(notification.message)}</span><time>${escapeHTML(formatDateTime(notification.createdAt))}</time></button>`).join("")}`
      : '<div class="empty-state">No case updates yet.</div>';
  } catch (error) {
    $("citizenCases").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function showCitizenCase(caseId) {
  if (!currentUser || currentUser.role !== "citizen") {
    requireCitizen("citizenDashboard");
    return;
  }
  try {
    const result = await apiGet(`/api/cases?caseId=${encodeURIComponent(caseId)}`);
    const caseRecord = result.cases[0];
    if (!caseRecord) {
      $("citizenCaseTimeline").innerHTML = '<div class="empty-state">No case with that ID belongs to your account.</div>';
      return;
    }
    renderCaseTimeline(caseRecord, "citizenCaseTimeline");
  } catch (error) {
    $("citizenCaseTimeline").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

$("caseSearchForm").addEventListener("submit", async event => {
  event.preventDefault();
  const caseId = $("citizenCaseId").value.trim().toUpperCase();
  if (!caseId) {
    showToast("Enter a Case ID to search.");
    return;
  }
  await showCitizenCase(caseId);
});

async function markNotificationsRead() {
  try {
    await apiPost("/api/notifications/read");
    await renderCitizenDashboard();
  } catch (error) {
    showToast(error.message);
  }
}

async function renderPolice() {
  if (!currentUser || currentUser.role !== "police") {
    showPage("login");
    setLoginRole("police");
    return;
  }
  try {
    const [{ cases }, db] = await Promise.all([apiGet("/api/cases"), Promise.resolve(readDB())]);
    $("policeMetrics").innerHTML = `<div class="metric"><strong>${cases.filter(item => !item.verified).length}</strong><span>Awaiting verification</span></div><div class="metric"><strong>${cases.filter(item => item.verified && item.currentStatus !== "Case Closed").length}</strong><span>Active cases</span></div><div class="metric"><strong>${db.found.length}</strong><span>Found-person reports</span></div><div class="metric"><strong>${cases.filter(item => item.currentStatus === "Case Closed").length}</strong><span>Closed cases</span></div>`;
    renderPoliceTable();
  } catch (error) {
    $("policeTable").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

function setPoliceTab(tab, button) {
  policeTab = tab;
  document.querySelectorAll(".tab-btn").forEach(item => item.classList.remove("active"));
  button.classList.add("active");
  $("policeCaseTimeline").innerHTML = "";
  $("policeCaseTimeline").classList.add("hidden");
  renderPoliceTable();
}

function policeStatusControl(caseRecord) {
  if (!caseRecord.verified) {
    return `<button class="btn btn-primary" onclick="approveMissing('${escapeHTML(caseRecord.caseId)}')">Verify &amp; publish</button>`;
  }
  return `<div class="case-update-controls"><select id="status-${escapeHTML(caseRecord.caseId)}">${CASE_STATUSES.map(status => `<option value="${escapeHTML(status)}" ${caseRecord.currentStatus === status ? "selected" : ""}>${escapeHTML(status)}</option>`).join("")}</select><textarea id="remarks-${escapeHTML(caseRecord.caseId)}" rows="2" maxlength="2000" placeholder="Investigation remarks (optional)"></textarea><button class="btn btn-primary" onclick="updateCaseStatus('${escapeHTML(caseRecord.caseId)}')">Save update</button></div>`;
}

function policeCaseTable(cases, showControls) {
  if (!cases.length) return '<div class="empty-state">No cases match your search.</div>';
  return `<div class="table-wrap"><table><thead><tr><th>Case ID</th><th>Missing person</th><th>Location</th><th>Citizen / contact</th><th>Current status</th><th>Assigned officer / station</th>${showControls ? "<th>Update</th>" : ""}</tr></thead><tbody>${cases.map(item => `<tr><td>${escapeHTML(item.caseId)}</td><td>${escapeHTML(item.personName)}<br><small>Age ${escapeHTML(item.age)}</small><br><button class="text-btn" onclick="showPoliceCase('${escapeHTML(item.caseId)}')">Information about lost person</button></td><td>${escapeHTML(item.location)}</td><td>${escapeHTML(item.citizenName || item.reporterName)}<br><small>${escapeHTML(item.reporterPhone || "")}</small></td><td>${statusBadge(item.currentStatus)}${item.verified ? "" : "<br><small>Awaiting police verification</small>"}</td><td>${escapeHTML(item.assignedOfficer ? `${item.assignedOfficer.name} (${item.assignedOfficer.policeId})` : "Not assigned")}<br><small>${escapeHTML(item.assignedStation || "—")}</small></td>${showControls ? `<td>${policeStatusControl(item)}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
}

async function renderPoliceTable() {
  if (!currentUser || currentUser.role !== "police") return;
  if (policeTab === "closed") {
    try {
      const { cases } = await apiGet("/api/cases?status=Case%20Closed");
      $("policeTable").innerHTML = policeCaseTable(cases, false);
    } catch (error) {
      $("policeTable").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
    }
    return;
  }
  if (policeTab === "cases") {
    await renderCaseManager();
    return;
  }
  if (policeTab === "found") {
    const foundReports = readDB().found;
    $("policeTable").innerHTML = foundReports.length
      ? `<div class="table-wrap"><table><thead><tr><th>Age</th><th>Location</th><th>Submitted</th><th>Contact</th><th>Status</th></tr></thead><tbody>${foundReports.map(item => `<tr><td>${escapeHTML(item.age || "—")}</td><td>${escapeHTML(item.location)}</td><td>${escapeHTML(formatDateTime(item.submitted))}</td><td>${escapeHTML(item.phone || "—")}</td><td><select onchange="updateStatus('found',${item.id},this.value)">${["Found information", "Under review", "Referred to police", "Resolved"].map(status => `<option ${item.status === status ? "selected" : ""}>${status}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>`
      : '<div class="empty-state">No found-person reports in this browser.</div>';
    return;
  }
  try {
    const { cases } = await apiGet("/api/cases");
    $("policeTable").innerHTML = policeCaseTable(cases, true);
  } catch (error) {
    $("policeTable").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function renderCaseManager() {
  $("policeTable").innerHTML = `<div class="case-manager-search"><input id="policeCaseQuery" placeholder="Search Case ID, person, or location"><select id="policeCaseStatus"><option value="">All statuses</option>${CASE_STATUSES.map(status => `<option value="${escapeHTML(status)}">${escapeHTML(status)}</option>`).join("")}</select><button class="btn btn-primary" onclick="searchPoliceCases()">Search cases</button></div><div id="policeCaseResults"><div class="empty-state">Loading cases…</div></div>`;
  await searchPoliceCases();
}

async function searchPoliceCases() {
  const query = $("policeCaseQuery")?.value.trim() || "";
  const status = $("policeCaseStatus")?.value || "";
  const parameters = new URLSearchParams();
  if (query) parameters.set("q", query);
  if (status) parameters.set("status", status);
  try {
    const { cases } = await apiGet(`/api/cases?${parameters.toString()}`);
    if ($("policeCaseResults")) $("policeCaseResults").innerHTML = policeCaseTable(cases, true);
  } catch (error) {
    if ($("policeCaseResults")) $("policeCaseResults").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function approveMissing(caseId) {
  try {
    await apiPost(`/api/cases/${encodeURIComponent(caseId)}/verify`);
    showToast("Case verified, assigned, and published.");
    await renderPolice();
    renderSearch();
    renderHome();
  } catch (error) {
    showToast(error.message);
  }
}

async function updateCaseStatus(caseId) {
  const status = $(`status-${caseId}`).value;
  const remarks = $(`remarks-${caseId}`).value.trim();
  try {
    await apiPost(`/api/cases/${encodeURIComponent(caseId)}/status`, { status, remarks });
    showToast(status === "Case Closed"
      ? "Case closed and moved to the police archive. Citizens cannot see the closure decision."
      : status === "Person Found"
        ? "Person Found recorded for police review. This status is hidden from citizens."
        : "Case status and police update saved.");
    await renderPoliceTable();
    await renderPolice();
    renderHome();
  } catch (error) {
    showToast(error.message);
  }
}

async function showPoliceCase(caseId) {
  try {
    const { cases } = await apiGet(`/api/cases?q=${encodeURIComponent(caseId)}`);
    const caseRecord = cases.find(item => item.caseId === caseId);
    if (!caseRecord) {
      showToast("Case not found.");
      return;
    }
    renderPoliceCaseDetails(caseRecord);
  } catch (error) {
    showToast(error.message);
  }
}

function updateStatus(type, id, status) {
  if (!currentUser || currentUser.role !== "police" || type !== "found") {
    showToast("Only police users can update found-person report status.");
    return;
  }
  const allowedStatuses = ["Found information", "Under review", "Referred to police", "Resolved"];
  if (!allowedStatuses.includes(status)) {
    showToast("Invalid report status.");
    return;
  }
  const db = readDB();
  const item = db.found.find(report => report.id === id);
  if (!item) {
    showToast("Report not found.");
    return;
  }
  item.status = status;
  saveDB(db);
  renderPoliceTable();
  renderSearch();
  renderHome();
  showToast("Case status updated.");
}

$("searchInput").addEventListener("input", renderSearch);
$("statusFilter").addEventListener("change", renderSearch);

window.addEventListener("load", async () => {
  try {
    const result = await apiGet("/api/session");
    currentUser = result.user;
  } catch (error) {
    if (error.status !== 401) showToast(error.message);
  }
  updateNav();
  renderHome();
});
