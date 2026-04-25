import { apiInitializer } from "discourse/lib/api";

export default apiInitializer("1.8.0", (api) => {
  const pluginSettings = typeof settings === "undefined" ? {} : settings;

  if (pluginSettings.vs_moddb_enabled === false) {
    return;
  }

  const API_BASE = "/vs-moddb";
  const MODDB_WEB_BASE = "https://mods.vintagestory.at";
  const MAX_CARDS = clamp(parseInt(pluginSettings.vs_moddb_max_cards ?? 12, 10), 1, 50);

  const modInfoPromiseCache = new Map();
  let allModsPromise = null;

  api.decorateCookedElement(
    (cooked, helper) => {
      if (!isFirstPost(cooked, helper)) {
        return;
      }

      const candidates = extractCandidates(cooked).slice(0, MAX_CARDS);
      const sourceKey = candidates.map((c) => c.key).sort().join("|");
      const existing = cooked.querySelector(".vs-mod-cards");

      if (!candidates.length) {
        existing?.remove();
        return;
      }

      if (existing?.dataset?.sourceKey === sourceKey) {
        return;
      }

      void renderCards(cooked, candidates, sourceKey);
    },
    { id: "vs-mod-cards", onlyStream: true }
  );

  function isFirstPost(cooked, helper) {
    const model = helper?.getModel?.();
    if (model?.post_number != null) {
      return Number(model.post_number) === 1;
    }

    const post = cooked.closest("[data-post-number]");
    return post?.getAttribute("data-post-number") === "1";
  }

  function extractCandidates(cooked) {
    const out = [];
    const seen = new Set();

    cooked.querySelectorAll("a[href]").forEach((a) => {
      if (a.closest(".vs-mod-cards")) {
        return;
      }

      const candidate = parseModLink(a.href);
      if (!candidate || seen.has(candidate.key)) {
        return;
      }

      seen.add(candidate.key);
      out.push(candidate);
    });

    return out;
  }

  function parseModLink(href) {
    let url;

    try {
      url = new URL(href, window.location.origin);
    } catch {
      return null;
    }

    const host = url.hostname.toLowerCase();
    if (host !== "mods.vintagestory.at" && host !== "moddb2.vintagestory.at") {
      return null;
    }

    const path = url.pathname.replace(/\/+$/, "");
    const byAssetId = path.match(/^\/show\/mod\/(\d+)$/i);
    if (byAssetId) {
      const assetId = Number(byAssetId[1]);
      return { type: "assetId", value: assetId, key: `asset:${assetId}` };
    }

    const parts = path.split("/").filter(Boolean);
    if (!parts.length) {
      return null;
    }

    const first = decodeURIComponent(parts[0]).trim();
    const reserved = new Set([
      "show",
      "api",
      "list",
      "download",
      "uploads",
      "terms",
      "login",
      "logout",
      "register",
      "user",
      "mod",
      "mods",
    ]);

    if (reserved.has(first.toLowerCase())) {
      return null;
    }

    return {
      type: "identifier",
      value: first,
      key: `id:${first.toLowerCase()}`,
    };
  }

  async function renderCards(cooked, candidates, sourceKey) {
    const runId = `${Date.now()}-${Math.random()}`;
    cooked.dataset.vsModCardsRunId = runId;

    const section = document.createElement("section");
    section.className = "vs-mod-cards";
    section.dataset.sourceKey = sourceKey;

    const title = document.createElement("h3");
    title.className = "vs-mod-cards__title";
    title.textContent = "本帖相关模组";
    section.appendChild(title);

    const loading = document.createElement("div");
    loading.className = "vs-mod-cards__loading";
    loading.textContent = "正在加载模组信息...";
    section.appendChild(loading);

    cooked.querySelector(".vs-mod-cards")?.remove();
    cooked.appendChild(section);

    let mods = [];
    let errorMessage = "";

    try {
      const resolvedMods = await Promise.all(candidates.map((c) => resolveMod(c)));
      const uniqueMap = new Map();

      resolvedMods.filter(Boolean).forEach((mod) => {
        const key = String(
          pick(mod, "modid", "modId") ??
            pick(mod, "assetid", "assetId") ??
            pick(mod, "urlalias", "urlAlias") ??
            pick(mod, "name") ??
            Math.random()
        );

        if (!uniqueMap.has(key)) {
          uniqueMap.set(key, mod);
        }
      });

      mods = [...uniqueMap.values()];
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error("[vs-mod-cards] failed:", error);
      errorMessage = error?.message || String(error);
    }

    if (cooked.dataset.vsModCardsRunId !== runId) {
      return;
    }

    loading.remove();

    if (!mods.length) {
      const empty = document.createElement("div");
      empty.className = "vs-mod-cards__empty";
      empty.textContent = errorMessage
        ? `未能加载模组信息：${errorMessage}`
        : "未能加载模组信息。";
      section.appendChild(empty);
      return;
    }

    const grid = document.createElement("div");
    grid.className = "vs-mod-cards__grid";
    section.appendChild(grid);

    mods.forEach((mod) => {
      grid.appendChild(buildCard(mod));
    });
  }

  function buildCard(mod) {
    const card = document.createElement("article");
    card.className = "vs-mod-card";

    const logoRaw = pick(
      mod,
      "logofilename",
      "logoFilename",
      "logofile",
      "logo",
      "modiconpath",
      "modIconPath"
    );
    const logoUrl = toAbsoluteModdbUrl(logoRaw);
    if (logoUrl) {
      const logo = document.createElement("img");
      logo.className = "vs-mod-card__logo";
      logo.loading = "lazy";
      logo.alt = pick(mod, "name") || "mod";
      logo.src = logoUrl;
      logo.onerror = () => logo.remove();
      card.appendChild(logo);
    }

    const body = document.createElement("div");
    body.className = "vs-mod-card__body";
    card.appendChild(body);

    const name = document.createElement("a");
    name.className = "vs-mod-card__name";
    name.href = modPageUrl(mod);
    name.target = "_blank";
    name.rel = "noopener noreferrer";
    name.textContent = pick(mod, "name") || "(无名称)";
    body.appendChild(name);

    const author = pick(mod, "author");
    const side = pick(mod, "side");
    const downloadsNum = Number(pick(mod, "downloads"));

    const meta = document.createElement("div");
    meta.className = "vs-mod-card__meta";
    meta.textContent = [
      author ? `作者: ${author}` : null,
      side ? `端: ${side}` : null,
      Number.isFinite(downloadsNum) ? `下载: ${downloadsNum.toLocaleString()}` : null,
    ]
      .filter(Boolean)
      .join("  |  ");
    body.appendChild(meta);

    const tagsRaw = pick(mod, "tags");
    const tagsList = Array.isArray(tagsRaw) ? tagsRaw : [];
    const tags = document.createElement("div");
    tags.className = "vs-mod-card__tags";
    tags.textContent = tagsList.length
      ? tagsList.map((t) => `#${String(t)}`).join(" ")
      : "无标签";
    body.appendChild(tags);

    const summary = document.createElement("div");
    summary.className = "vs-mod-card__summary";
    summary.textContent = truncate(
      stripHtml(pick(mod, "text", "summary", "description") || ""),
      140
    );
    body.appendChild(summary);

    const actions = document.createElement("div");
    actions.className = "vs-mod-card__actions";
    body.appendChild(actions);

    const openButton = document.createElement("a");
    openButton.className = "btn btn-primary btn-small";
    openButton.href = modPageUrl(mod);
    openButton.target = "_blank";
    openButton.rel = "noopener noreferrer";
    openButton.textContent = "打开页面";
    actions.appendChild(openButton);

    const releaseButton = document.createElement("button");
    releaseButton.className = "btn btn-default btn-small";
    releaseButton.type = "button";
    releaseButton.textContent = "选择版本下载";
    releaseButton.addEventListener("click", () => openReleasesModal(mod));
    actions.appendChild(releaseButton);

    return card;
  }

  function openReleasesModal(mod) {
    const releasesRaw = pick(mod, "releases");
    const releases = Array.isArray(releasesRaw) ? [...releasesRaw] : [];
    releases.sort((a, b) =>
      String(pick(b, "created") || "").localeCompare(String(pick(a, "created") || ""))
    );

    const overlay = document.createElement("div");
    overlay.className = "vs-mod-modal";

    const panel = document.createElement("div");
    panel.className = "vs-mod-modal__panel";
    overlay.appendChild(panel);

    const head = document.createElement("div");
    head.className = "vs-mod-modal__head";
    panel.appendChild(head);

    const title = document.createElement("h4");
    title.className = "vs-mod-modal__title";
    title.textContent = `${pick(mod, "name") || "模组"} - 版本列表`;
    head.appendChild(title);

    const closeButton = document.createElement("button");
    closeButton.className = "btn btn-icon no-text vs-mod-modal__close";
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "关闭");
    closeButton.textContent = "×";
    head.appendChild(closeButton);

    const body = document.createElement("div");
    body.className = "vs-mod-modal__body";
    panel.appendChild(body);

    if (!releases.length) {
      const empty = document.createElement("div");
      empty.className = "vs-mod-modal__empty";
      empty.textContent = "这个模组没有可下载的版本信息。";
      body.appendChild(empty);
    } else {
      releases.forEach((release) => {
        const row = document.createElement("div");
        row.className = "vs-rel-row";

        const left = document.createElement("div");
        left.className = "vs-rel-row__left";
        row.appendChild(left);

        const version = document.createElement("div");
        version.className = "vs-rel-row__version";
        const releaseVersion = pick(release, "modversion", "modVersion");
        version.textContent = releaseVersion ? `v${releaseVersion}` : "未知版本";
        left.appendChild(version);

        const info = document.createElement("div");
        info.className = "vs-rel-row__info";
        const gameVersionsRaw = pick(release, "tags");
        const gameVersions = Array.isArray(gameVersionsRaw)
          ? gameVersionsRaw.map((v) => String(v)).join(", ")
          : "未知";
        const created = String(pick(release, "created") || "").slice(0, 10) || "未知日期";
        const downloads = Number(pick(release, "downloads"));
        info.textContent = `游戏版本: ${gameVersions} | 日期: ${created} | 下载: ${
          Number.isFinite(downloads) ? downloads.toLocaleString() : "-"
        }`;
        left.appendChild(info);

        const right = document.createElement("div");
        right.className = "vs-rel-row__right";
        row.appendChild(right);

        const fileRaw = pick(release, "mainfile", "mainFile");
        const fileUrl = toAbsoluteModdbUrl(fileRaw);
        if (fileUrl) {
          const downloadLink = document.createElement("a");
          downloadLink.className = "btn btn-primary btn-small";
          downloadLink.href = fileUrl;
          downloadLink.target = "_blank";
          downloadLink.rel = "noopener noreferrer";
          downloadLink.textContent = "下载";
          right.appendChild(downloadLink);
        } else {
          const noFile = document.createElement("span");
          noFile.className = "vs-rel-row__no-file";
          noFile.textContent = "无文件";
          right.appendChild(noFile);
        }

        body.appendChild(row);
      });
    }

    const close = () => {
      document.removeEventListener("keydown", onKeyDown);
      overlay.remove();
    };

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        close();
      }
    };

    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) {
        close();
      }
    });
    closeButton.addEventListener("click", close);
    document.addEventListener("keydown", onKeyDown);
    document.body.appendChild(overlay);
  }

  async function resolveMod(candidate) {
    if (candidate.type === "identifier") {
      return getModByIdentifier(candidate.value);
    }

    if (candidate.type === "assetId") {
      try {
        const direct = await getModByIdentifier(String(candidate.value));
        if (Number(pick(direct, "assetid", "assetId")) === Number(candidate.value)) {
          return direct;
        }
      } catch {
        // Fallback below.
      }

      const resolvedId = await resolveModIdByAssetId(candidate.value);
      if (!resolvedId) {
        return null;
      }
      return getModByIdentifier(String(resolvedId));
    }

    return null;
  }

  async function getModByIdentifier(identifier) {
    const key = String(identifier).toLowerCase();

    if (!modInfoPromiseCache.has(key)) {
      const promise = fetchJson(`/mod/${encodeURIComponent(identifier)}`)
        .then((data) => {
          if (!isStatusOk(data) || !pick(data, "mod")) {
            throw new Error(`mod lookup failed: ${identifier}`);
          }
          return pick(data, "mod");
        })
        .catch((error) => {
          modInfoPromiseCache.delete(key);
          throw error;
        });

      modInfoPromiseCache.set(key, promise);
    }

    return modInfoPromiseCache.get(key);
  }

  async function resolveModIdByAssetId(assetId) {
    const mods = await getAllModsSummary();
    const found = mods.find(
      (mod) => Number(pick(mod, "assetid", "assetId")) === Number(assetId)
    );
    if (!found) {
      return null;
    }

    const modIdStrs = pick(found, "modidstrs", "modIdStrs");
    return (
      pick(found, "modid", "modId") ||
      (Array.isArray(modIdStrs) && modIdStrs.length ? modIdStrs[0] : null) ||
      pick(found, "urlalias", "urlAlias") ||
      null
    );
  }

  async function getAllModsSummary() {
    if (!allModsPromise) {
      allModsPromise = fetchJson("/mods")
        .then((data) => {
          if (!isStatusOk(data) || !Array.isArray(pick(data, "mods"))) {
            throw new Error("mods list lookup failed");
          }
          return pick(data, "mods");
        })
        .catch((error) => {
          allModsPromise = null;
          throw error;
        });
    }

    return allModsPromise;
  }

  async function fetchJson(path) {
    const response = await fetch(`${API_BASE}${path}`, {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${path}`);
    }

    return response.json();
  }

  function isStatusOk(data) {
    return String(pick(data, "statuscode", "statusCode")) === "200";
  }

  function modPageUrl(mod) {
    const alias = pick(mod, "urlalias", "urlAlias");
    const assetId = pick(mod, "assetid", "assetId");
    const modId = pick(mod, "modid", "modId");

    if (alias) {
      return `${MODDB_WEB_BASE}/${alias}`;
    }
    if (assetId) {
      return `${MODDB_WEB_BASE}/show/mod/${assetId}`;
    }
    return `${MODDB_WEB_BASE}/api/mod/${modId}`;
  }

  function toAbsoluteModdbUrl(value) {
    if (!value) {
      return null;
    }

    try {
      return new URL(String(value), MODDB_WEB_BASE).toString();
    } catch {
      return null;
    }
  }

  function pick(obj, ...keys) {
    if (!obj) {
      return null;
    }

    for (const key of keys) {
      if (obj[key] !== undefined && obj[key] !== null) {
        return obj[key];
      }
    }

    return null;
  }

  function stripHtml(html) {
    const div = document.createElement("div");
    div.innerHTML = String(html || "");
    return (div.textContent || "").replace(/\s+/g, " ").trim();
  }

  function truncate(text, maxLength) {
    if (!text) {
      return "";
    }
    return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
  }

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) {
      return min;
    }
    return Math.max(min, Math.min(max, value));
  }
});
