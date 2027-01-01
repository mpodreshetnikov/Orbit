// Service Worker for PWA functionality

// ---------------------------------------------------------------------------
// App language: read from Cache API (written by app from localStorage), fallback to navigator
// ---------------------------------------------------------------------------
var SW_LOCALE_CACHE_NAME = "app-prefs";
var SW_LOCALE_CACHE_KEY = "/app-locale";

function getDeviceLangSync() {
  try {
    var lang =
      self.navigator && self.navigator.language ? self.navigator.language.split("-")[0] : "en";
    return lang === "ru" ? "ru" : "en";
  } catch (_) {
    return "en";
  }
}

function getAppLang() {
  try {
    if (!self.caches || !self.caches.open) return Promise.resolve(getDeviceLangSync());
    return self.caches
      .open(SW_LOCALE_CACHE_NAME)
      .then(function (cache) {
        return cache.match(SW_LOCALE_CACHE_KEY);
      })
      .then(function (response) {
        if (response) return response.text();
        return null;
      })
      .then(function (lang) {
        if (lang === "ru" || lang === "en") return lang;
        return getDeviceLangSync();
      })
      .catch(function () {
        return getDeviceLangSync();
      });
  } catch (_) {
    return Promise.resolve(getDeviceLangSync());
  }
}

// ---------------------------------------------------------------------------
// Default assets
// ---------------------------------------------------------------------------
var DEFAULT_ICON = "/icons/icon-192x192.png";

// ---------------------------------------------------------------------------
// Title prefix helpers
// ---------------------------------------------------------------------------
function resolveTitlePrefix(n) {
  if (!n) return null;
  if (Object.prototype.hasOwnProperty.call(n, "title_prefix")) {
    return n.title_prefix || null;
  }
  if (Object.prototype.hasOwnProperty.call(n, "titlePrefix")) {
    return n.titlePrefix || null;
  }
  return n.person_name || n.personName || null;
}

function applyTitlePrefix(title, prefix) {
  if (!prefix) return title;
  var prefixLabel = String(prefix).trim();
  if (!prefixLabel) return title;
  var prefixText = "(" + prefixLabel + ") ";
  return title.startsWith(prefixText) ? title : prefixText + title;
}

// ---------------------------------------------------------------------------
// Notification type handlers
// Add a new type by adding an entry to NOTIFICATION_TYPE_HANDLERS.
// Each handler can define: icon, badge, image, getActions(lang), getTitle(n, lang), getBody(n, lang), getData(n), onActionClick(event, data, action).
// ---------------------------------------------------------------------------

// Plural category for unit labels (CLDR-style: en one/other; ru one/few/many/other).
function getPluralCategory(lang, count) {
  var n = Math.abs(parseInt(count, 10)) || 0;
  if (lang === "ru") {
    var mod10 = n % 10,
      mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return "one";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "few";
    if (mod10 === 0 || (mod10 >= 5 && mod10 <= 9) || (mod100 >= 11 && mod100 <= 14)) return "many";
    return "other";
  }
  return n === 1 ? "one" : "other";
}

var UNIT_LABELS = {
  en: {
    pill: { one: "pill", other: "pills" },
    capsule: { one: "capsule", other: "capsules" },
    ml: { one: "ml", other: "ml" },
    drops: { one: "drops", other: "drops" },
    milligram: { one: "mg", other: "mg" },
    gram: { one: "g", other: "g" },
    iu: { one: "IU", other: "IU" },
    ampoule: { one: "ampoule", other: "ampoules" },
    injection: { one: "injection", other: "injections" },
    inhalation: { one: "inhalation", other: "inhalations" },
    patch: { one: "patch", other: "patches" },
    application: { one: "application", other: "applications" },
    spray: { one: "spray", other: "sprays" },
    portion: { one: "portion", other: "portions" },
    tablespoon: { one: "tablespoon", other: "tablespoons" },
    teaspoon: { one: "teaspoon", other: "teaspoons" },
    unit: { one: "unit", other: "units" },
    suppository: { one: "suppository", other: "suppositories" },
    other: { one: "other", other: "other" },
  },
  ru: {
    pill: { one: "таблетка", few: "таблетки", many: "таблеток", other: "таблеток" },
    capsule: { one: "капсула", few: "капсулы", many: "капсул", other: "капсул" },
    ml: { one: "мл", few: "мл", many: "мл", other: "мл" },
    drops: { one: "капля", few: "капли", many: "капель", other: "капель" },
    milligram: { one: "мг", few: "мг", many: "мг", other: "мг" },
    gram: { one: "г", few: "г", many: "г", other: "г" },
    iu: { one: "МЕ", few: "МЕ", many: "МЕ", other: "МЕ" },
    ampoule: { one: "ампула", few: "ампулы", many: "ампул", other: "ампул" },
    injection: { one: "инъекция", few: "инъекции", many: "инъекций", other: "инъекций" },
    inhalation: { one: "ингаляция", few: "ингаляции", many: "ингаляций", other: "ингаляций" },
    patch: { one: "пластырь", few: "пластыря", many: "пластырей", other: "пластырей" },
    application: { one: "нанесение", few: "нанесения", many: "нанесений", other: "нанесений" },
    spray: {
      one: "впрыскивание",
      few: "впрыскивания",
      many: "впрыскиваний",
      other: "впрыскиваний",
    },
    portion: { one: "порция", few: "порции", many: "порций", other: "порций" },
    tablespoon: { one: "ст. ложка", few: "ст. ложки", many: "ст. ложек", other: "ст. ложек" },
    teaspoon: { one: "ч. ложка", few: "ч. ложки", many: "ч. ложек", other: "ч. ложек" },
    unit: { one: "единица", few: "единицы", many: "единиц", other: "единиц" },
    suppository: { one: "свеча", few: "свечи", many: "свечей", other: "свечей" },
    other: { one: "другое", few: "другое", many: "другое", other: "другое" },
  },
};

function translateUnit(unitKey, lang, count) {
  if (!unitKey || typeof unitKey !== "string") return translateUnit("pill", lang, count);
  var key = unitKey.toLowerCase();
  var langMap = UNIT_LABELS[lang] || UNIT_LABELS.en;
  var forms = langMap[key] || UNIT_LABELS.en[key];
  if (!forms || typeof forms !== "object") return key;
  var category = getPluralCategory(lang, count);
  return forms[category] != null ? forms[category] : forms.other;
}

var MEDICATION_TITLES = { en: "Medications", ru: "Лекарства" };
var MEDICATION_ACTION_LABELS = {
  en: { confirm: "Confirm", skip: "Skip" },
  ru: { confirm: "Подтвердить", skip: "Пропустить" },
};

function getMedicationTitle(n, lang) {
  return MEDICATION_TITLES[lang] || MEDICATION_TITLES.en;
}

function getMedicationActionLabels(lang) {
  return MEDICATION_ACTION_LABELS[lang] || MEDICATION_ACTION_LABELS.en;
}

function getMedicationBody(n, lang) {
  if (n.medicationName == null || n.amount == null) return n.body;
  var amount = parseInt(n.amount, 10) || 0;
  var unitLabel = translateUnit(n.unit, lang, amount);
  return n.medicationName + " — " + n.amount + " " + unitLabel;
}

function getMedicationData(n) {
  var doseEventIds = Array.isArray(n.dose_event_ids)
    ? n.dose_event_ids
    : n.dose_event_id != null
      ? [n.dose_event_id]
      : [];
  return { dose_event_ids: doseEventIds };
}

function getNotificationInstanceId(n) {
  if (n && n.id != null) return String(n.id);
  if (n && n.dose_event_id != null) return String(n.dose_event_id);
  if (n && Array.isArray(n.dose_event_ids) && n.dose_event_ids.length)
    return n.dose_event_ids.join("-");
  return String(Date.now());
}

/** Resolves a type handler for a given notification type. Multiple types can share one handler. */
function getTypeHandler(type) {
  if (type === "medication" || type === "medication_snoozed") {
    return NOTIFICATION_TYPE_HANDLERS.medication;
  }
  return NOTIFICATION_TYPE_HANDLERS[type] || null;
}

var MONEY_IMPORT_SOURCE_LABELS = {
  ru: { tbank_web: "Т-Банка", alfa_web: "Альфа-Банка" },
  en: { tbank_web: "T-Bank", alfa_web: "Alfa-Bank" },
};

var MONEY_IMPORT_FAILED_TEXT = {
  ru: {
    title: function (label) {
      return label ? "Автоимпорт " + label + " не удался" : "Автоимпорт не удался";
    },
    body: "Выгрузка не прошла. Возможно, нужно войти в банк. Нажмите, чтобы открыть импорт.",
  },
  en: {
    title: function (label) {
      return label ? "Automatic " + label + " import failed" : "Automatic import failed";
    },
    body: "The import did not go through. You may need to sign in to the bank. Tap to open import.",
  },
};

function getMoneyImportSourceLabel(source, lang) {
  var labels = MONEY_IMPORT_SOURCE_LABELS[lang] || MONEY_IMPORT_SOURCE_LABELS.en;
  return (source && labels[source]) || null;
}

var NOTIFICATION_TYPE_HANDLERS = {
  // An automatic money import that failed. One per bank: a later failure replaces the earlier.
  money_import_failed: {
    tag: function (n) {
      return "money-import-failed-" + (n.source || "unknown");
    },
    renotify: true,
    getTitle: function (n, lang) {
      var text = MONEY_IMPORT_FAILED_TEXT[lang] || MONEY_IMPORT_FAILED_TEXT.en;
      return text.title(getMoneyImportSourceLabel(n.source, lang));
    },
    getBody: function (_n, lang) {
      return (MONEY_IMPORT_FAILED_TEXT[lang] || MONEY_IMPORT_FAILED_TEXT.en).body;
    },
  },
  medication: {
    icon: "/icons/icon-512x512.png",
    badge: "/icons/pills-128x128.png",
    tag: function (n) {
      var personId = n.person_id || n.personId || "";
      var groupKey = "medication-" + (personId ? personId : "no-person");
      return groupKey;
    },
    renotify: true,
    // Single action (taken) to avoid Android bug where only the last action works when multiple are shown
    getActions: function (lang) {
      var labels = getMedicationActionLabels(lang);
      return [{ action: "confirm", title: labels.confirm }];
    },
    getTitle: function (n, lang) {
      return n.medicationName != null && n.amount != null
        ? getMedicationTitle(n, lang)
        : n.title || "Notification";
    },
    getBody: function (n, lang) {
      var items = n.medItems || (n.med_items && Array.isArray(n.med_items) ? n.med_items : null);
      if (Array.isArray(items) && items.length > 0) {
        return items
          .map(function (item) {
            return getMedicationBody(
              {
                medicationName: item.medicationName,
                amount: item.amount,
                unit: item.unit,
                body: item.body,
              },
              lang,
            );
          })
          .join("\n");
      }
      return n.medicationName != null && n.amount != null
        ? getMedicationBody(n, lang)
        : n.body || "";
    },
    getData: function (n, baseData) {
      var extra = getMedicationData(n);
      var personId = baseData.person_id || null;
      var groupKey = "medication-" + (personId ? personId : "no-person");
      var instanceId = getNotificationInstanceId(n);
      var medItems = n.medItems || (n.med_items && Array.isArray(n.med_items) ? n.med_items : null);
      var payload = Object.assign({}, baseData, extra, {
        groupKey: groupKey,
        instanceId: instanceId,
      });
      if (Array.isArray(medItems) && medItems.length > 0) payload.med_items = medItems;
      if (n.title_prefix != null) payload.title_prefix = n.title_prefix;
      if (n.titlePrefix != null) payload.titlePrefix = n.titlePrefix;
      if (n.person_name != null) payload.person_name = n.person_name;
      if (n.personName != null) payload.personName = n.personName;
      return payload;
    },
    onActionClick: function (event, data, action) {
      var doseEventIds = data.dose_event_ids;
      console.log(
        "[SW] medication onActionClick: action =",
        JSON.stringify(action),
        "dose_event_ids =",
        JSON.stringify(doseEventIds),
      );
      if (!Array.isArray(doseEventIds) || doseEventIds.length === 0) return null;
      if (action !== "confirm" && action !== "skip") return null;
      var apiAction = action === "confirm" ? "taken" : "skipped";
      console.log("[SW] medication onActionClick: apiAction =", apiAction);

      // Best-effort: try API route (may fail if auth cookies expired on mobile)
      var fetchPromise = fetch(self.location.origin + "/api/notifications/medication-action", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dose_event_ids: doseEventIds,
          action: apiAction,
          raw_event_action: action,
        }),
      })
        .then(function (resp) {
          console.log("[SW] medication-action API response:", resp.status, resp.ok);
          if (resp.ok) return "api_ok";
          return "api_fail_" + resp.status;
        })
        .catch(function (err) {
          console.log("[SW] medication-action API error:", err);
          return "api_fail";
        });

      return Promise.all([fetchPromise]);
    },
  },
};

// ---------------------------------------------------------------------------
// Common: build options and show notification
// ---------------------------------------------------------------------------
function resolveUrl(n) {
  var url = n.url;
  if (!url) return "/";
  return url.startsWith("/") ? self.location.origin + url : url;
}

function buildNotificationOptions(n, lang) {
  var type = n.type || "";
  var handler = getTypeHandler(type);
  var baseData = {
    url: resolveUrl(n),
    type: type,
    person_id: n.person_id || n.personId || null,
  };
  var title = n.title || "Notification";
  var body = n.body;
  var icon = DEFAULT_ICON;
  var badge = DEFAULT_ICON;
  var image;
  var actions;
  var data = baseData;

  if (handler) {
    if (handler.icon != null) icon = handler.icon;
    if (handler.badge != null) badge = handler.badge;
    if (handler.image != null) image = handler.image;
    if (typeof handler.getTitle === "function") title = handler.getTitle(n, lang);
    if (typeof handler.getBody === "function") body = handler.getBody(n, lang);
    if (typeof handler.getActions === "function") actions = handler.getActions(lang);
    if (typeof handler.getData === "function") data = handler.getData(n, baseData);
  }

  var tag = n && n.tag ? n.tag : null;
  if (!tag && handler && handler.tag != null) {
    tag = typeof handler.tag === "function" ? handler.tag(n) : handler.tag;
  }
  if (!tag) {
    var fallbackPersonId = n && (n.person_id || n.personId) ? n.person_id || n.personId : "";
    if (n && n.id) {
      tag = "notification-" + (fallbackPersonId ? fallbackPersonId + "-" : "") + n.id;
    } else {
      tag = "notification-" + Date.now();
    }
  }
  var renotify = handler && handler.renotify != null ? handler.renotify : false;
  var options = {
    body: body,
    icon: icon,
    badge: badge,
    vibrate: [100, 50, 100],
    tag: tag,
    renotify: renotify,
    requireInteraction: true,
    data: data,
  };
  var prefix = resolveTitlePrefix(n);
  title = applyTitlePrefix(title, prefix);
  if (image != null) options.image = image;
  if (actions && actions.length > 0) {
    var max =
      self.Notification && typeof Notification.maxActions === "number"
        ? Notification.maxActions
        : actions.length;
    options.actions = actions.slice(0, Math.max(0, max));
  }
  return { title: title, options: options };
}

// ---------------------------------------------------------------------------
// Close older notifications from the same group, then show the new one
// ---------------------------------------------------------------------------
function closeSameGroupThenShow(built) {
  var groupKey = built.options && built.options.data && built.options.data.groupKey;

  return self.registration
    .getNotifications()
    .then(function (list) {
      if (!groupKey) return;
      list.forEach(function (notif) {
        var d = notif.data || {};
        if (d.groupKey === groupKey) notif.close();
      });
    })
    .then(function () {
      return self.registration.showNotification(built.title, built.options);
    });
}

// ---------------------------------------------------------------------------
// Common: handle action click (open URL or type-specific handler)
// ---------------------------------------------------------------------------
function openNotificationUrl(url, actionBaseUrl) {
  var base = actionBaseUrl || self.location.origin;
  var resolved = (url || "/").startsWith("http")
    ? url
    : base + (url.startsWith("/") ? url : "/" + url);
  return self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if (client.url.indexOf(self.registration.scope) !== -1 && "focus" in client) {
          client.navigate(resolved);
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(resolved);
    });
}

function handleNotificationClick(event, data, action) {
  var type = data.type || "";
  var handler = getTypeHandler(type);

  if (type === "time") {
    if (action === "dismiss") return null;
    return openTimeNotification(data.url);
  }

  if (handler && typeof handler.onActionClick === "function") {
    var result = handler.onActionClick(event, data, action);
    if (result && typeof result.then === "function") return result;
  }

  if (action === "dismiss") return null;
  if (action === "settings") {
    var url = data.url || "/";
    var settingsUrl = url.startsWith("http")
      ? new URL("/settings", url).href
      : (data.actionBaseUrl || self.location.origin) + "/settings";
    return openNotificationUrl(settingsUrl, data.actionBaseUrl);
  }

  var personId = data.person_id || data.personId;
  var urlToOpen = data.url || "/";
  if (personId) {
    var base = data.actionBaseUrl || self.location.origin;
    var fullUrl = urlToOpen.startsWith("http")
      ? urlToOpen
      : base + (urlToOpen.startsWith("/") ? urlToOpen : "/" + urlToOpen);
    try {
      var u = new URL(fullUrl);
      u.searchParams.set("personId", personId);
      urlToOpen = u.href;
    } catch (e) {
      urlToOpen =
        fullUrl +
        (fullUrl.indexOf("?") !== -1 ? "&" : "?") +
        "personId=" +
        encodeURIComponent(personId);
    }
  }
  return openNotificationUrl(urlToOpen, data.actionBaseUrl);
}

function openTimeNotification(url) {
  var origin = self.location.origin;
  var target = new URL("/time?section=inbox", origin);
  try {
    var candidate = new URL(url, origin);
    if (candidate.origin === origin && candidate.pathname === "/time") target = candidate;
  } catch (_) {
    // Open the Inbox if an old notification has an invalid destination.
  }
  return self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then(function (clients) {
      var client = clients.find(function (item) {
        return new URL(item.url).pathname === "/time" && "navigate" in item;
      });
      if (!client) return self.clients.openWindow(target.href);
      return client.navigate(target.href).then(
        function (navigated) {
          return navigated ? navigated.focus() : self.clients.openWindow(target.href);
        },
        function () {
          return self.clients.openWindow(target.href);
        },
      );
    });
}

function reportTimeTestPush(id) {
  return self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then(function (clients) {
      clients.forEach(function (client) {
        client.postMessage({ type: "timeTestPushReceived", id: id });
      });
    });
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
self.addEventListener("install", function (event) {
  console.log("Service Worker installing.");
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  console.log("Service Worker activated.");
  event.waitUntil(self.clients.claim());
});

// ---------------------------------------------------------------------------
// Push: show notifications (batch or single)
// ---------------------------------------------------------------------------
self.addEventListener("push", function (event) {
  if (!event.data) return;
  var data = event.data.json();
  if (data.notifications && Array.isArray(data.notifications)) {
    var promise = getAppLang().then(function (lang) {
      if (!self.registration.showNotification) return;
      // Show notifications sequentially (not in parallel) to avoid Android quirks
      var chain = Promise.resolve();
      data.notifications.forEach(function (n) {
        chain = chain.then(function () {
          var built = buildNotificationOptions(n, lang);
          return closeSameGroupThenShow(built).then(function () {
            if (n.type === "time") {
              if (n.isTest && typeof n.id === "string") return reportTimeTestPush(n.id);
              return;
            }
            var ids = n.ids && Array.isArray(n.ids) ? n.ids : n.id ? [n.id] : null;
            if (ids && ids.length > 0) {
              return fetch(self.location.origin + "/api/notifications/mark-shown", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(ids.length === 1 ? { id: ids[0] } : { ids: ids }),
              });
            }
          });
        });
      });
      return chain;
    });
    event.waitUntil(promise);
    return;
  }
  if (data.title) {
    var options = {
      body: data.body,
      icon: data.icon || DEFAULT_ICON,
      badge: data.badge || DEFAULT_ICON,
      vibrate: [100, 50, 100],
      requireInteraction: true,
      data: {
        dateOfArrival: Date.now(),
        primaryKey: data.primaryKey || "1",
        url: data.url || "/",
        type: data.type || "",
      },
    };
    event.waitUntil(self.registration.showNotification(data.title, options));
  }
});

// ---------------------------------------------------------------------------
// Notification click: dispatch to type handler or default (open URL)
// ---------------------------------------------------------------------------
self.addEventListener("notificationclick", function (event) {
  var rawAction = event.action;
  console.log(
    "[SW] notificationclick: event.action =",
    JSON.stringify(rawAction),
    "type =",
    JSON.stringify((event.notification.data || {}).type),
  );
  event.notification.close();

  var data = event.notification.data || {};
  var action = event.action || "";

  var result = handleNotificationClick(event, data, action);
  if (result && typeof result.then === "function") {
    event.waitUntil(result);
  }
});

// ---------------------------------------------------------------------------
// Message: medicationIntakeResolved (update or close notifications)
// ---------------------------------------------------------------------------
function handleMedicationIntakeResolved(resolvedIds) {
  var resolvedSet = new Set(resolvedIds);
  return self.registration.getNotifications().then(function (list) {
    var chain = Promise.resolve();
    list.forEach(function (notif) {
      var d = notif.data || {};
      var type = d.type;
      if (
        (type !== "medication" && type !== "medication_snoozed") ||
        !Array.isArray(d.dose_event_ids)
      )
        return;
      var doseEventIds = d.dose_event_ids;
      var hasAny = doseEventIds.some(function (id) {
        return resolvedSet.has(id);
      });
      if (!hasAny) return;
      var keptIndices = [];
      for (var i = 0; i < doseEventIds.length; i++) {
        if (!resolvedSet.has(doseEventIds[i])) keptIndices.push(i);
      }
      var newDoseEventIds = keptIndices.map(function (i) {
        return doseEventIds[i];
      });
      var medItems = d.med_items && Array.isArray(d.med_items) ? d.med_items : null;
      var newMedItems =
        medItems && medItems.length >= doseEventIds.length
          ? keptIndices.map(function (i) {
              return medItems[i];
            })
          : null;
      if (newDoseEventIds.length === 0) {
        chain = chain.then(function () {
          notif.close();
        });
        return;
      }
      if (!newMedItems) {
        chain = chain.then(function () {
          notif.close();
        });
        return;
      }
      var minimalN = {
        type: type,
        url: d.url || "/",
        person_id: d.person_id || null,
        personId: d.personId || null,
        title_prefix:
          d.title_prefix != null ? d.title_prefix : d.titlePrefix != null ? d.titlePrefix : null,
        person_name:
          d.person_name != null ? d.person_name : d.personName != null ? d.personName : null,
        med_items: newMedItems,
        dose_event_ids: newDoseEventIds,
      };
      chain = chain.then(function () {
        return getAppLang().then(function (lang) {
          if (!self.registration.showNotification) return notif.close();
          var built = buildNotificationOptions(minimalN, lang);
          notif.close();
          return closeSameGroupThenShow(built);
        });
      });
    });
    return chain;
  });
}

// ---------------------------------------------------------------------------
// Message: show notification (poll path — same logic as push)
// ---------------------------------------------------------------------------
self.addEventListener("message", function (event) {
  var data = event.data;
  if (!data) return;
  if (
    data.type === "medicationIntakeResolved" &&
    Array.isArray(data.dose_event_ids) &&
    data.dose_event_ids.length > 0
  ) {
    event.waitUntil(handleMedicationIntakeResolved(data.dose_event_ids));
    return;
  }
  if (data.type !== "showNotification" || !data.notification) return;
  var notification = data.notification;
  var client = event.source;
  getAppLang()
    .then(function (lang) {
      if (!self.registration.showNotification) return;
      var built = buildNotificationOptions(notification, lang);
      return closeSameGroupThenShow(built).then(function () {
        var ids =
          notification.ids && Array.isArray(notification.ids)
            ? notification.ids
            : notification.id
              ? [notification.id]
              : null;
        if (ids && ids.length > 0) {
          return fetch(self.location.origin + "/api/notifications/mark-shown", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(ids.length === 1 ? { id: ids[0] } : { ids: ids }),
          });
        }
      });
    })
    .then(function () {
      if (client && client.postMessage) {
        var idsToNotify =
          notification.ids && Array.isArray(notification.ids)
            ? notification.ids
            : notification.id
              ? [notification.id]
              : [];
        client.postMessage({ type: "notificationShown", ids: idsToNotify });
      }
    })
    .catch(function () {
      if (client && client.postMessage) {
        var idsToNotify =
          notification.ids && Array.isArray(notification.ids)
            ? notification.ids
            : notification.id
              ? [notification.id]
              : [];
        client.postMessage({ type: "notificationShown", ids: idsToNotify });
      }
    });
});

// ---------------------------------------------------------------------------
// Fetch (offline support)
// ---------------------------------------------------------------------------
self.addEventListener("fetch", function (event) {
  // Let the browser handle the request normally
});
