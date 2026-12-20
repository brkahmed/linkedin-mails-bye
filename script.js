(async () => {
  // === SETTINGS ===
  const DRY_RUN = false;            // Set true to preview without toggling
  const ONLY_CATEGORIES = [];       // e.g. ['Network catch-up updates'] or [] for all
  const SKIP_NON_EMAIL_SUBTITLES = true;
  const NAV_WAIT_MS = 10000;
  const SETTLE_MS = 700;
  const TOGGLE_CONFIRM_MS = 3500;

  // Emergency stop anytime in Console: window.__STOP_LI = true
  window.__STOP_LI = false;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const normKey = (s) => norm(s).replace(/[’‘]/g, "'").toLowerCase();
  const isStopped = () => window.__STOP_LI === true;

  const normPath = (raw) => {
    if (!raw) return '';
    try {
      return new URL(raw, location.origin).pathname.replace(/\/+$/, '').toLowerCase();
    } catch {
      return norm(raw).replace(/\/+$/, '').toLowerCase();
    }
  };

  const EMAIL_RE = /\be-?mail\b/i;
  const OTHER_CHANNEL_RE = /\b(push|in[\s-]?app|sms|text(?:\s+messages?)?)\b/i;
  const NON_EMAIL_ONLY_SUBTITLE_RE =
    /^(?:push|in[\s-]?app|sms|text(?:\s+messages?)?)(?:(?:\s*,\s*|\s+and\s+|\s*&\s*)(?:push|in[\s-]?app|sms|text(?:\s+messages?)?))*$/i;
  const BACK_RE = /^(?:←|\u2190|<|\s)*(?:go\s+)?back$/i;
  const CHOOSE_WHERE_RE = /choose where you get notified/i;
  const FOOTER_HREF_RE =
    /^(?:https?:\/\/[^/]+)?\/(help|legal|accessibility|m\/logout|feed)(\/|$|\?)/i;

  const summary = [];
  let matched = 0;
  let turnedOff = 0;
  let failed = 0;

  const getContentRoot = () =>
    document.querySelector('#workspace, main, [role="main"]') || document.body;

  const isVisible = (el) => {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  };

  const isInChrome = (el) =>
    Boolean(el && el.closest('aside, nav, header, footer, [inert]'));

  const isNavOrFooterLink = (el) => {
    if (el.tagName !== 'A') return false;
    const href = el.getAttribute('href') || '';
    if (!href) return false;
    return (
      el.getAttribute('target') === '_blank' ||
      FOOTER_HREF_RE.test(href) ||
      /\/mypreferences\/d\/categories\//i.test(href)
    );
  };

  const isBackLink = (el) => {
    if (!el) return false;
    const aria = norm(el.getAttribute('aria-label'));
    if (BACK_RE.test(aria)) return true;
    const clone = el.cloneNode(true);
    clone.querySelectorAll('svg').forEach((n) => n.remove());
    return BACK_RE.test(norm(clone.textContent));
  };

  const getCleanLabel = (el) => {
    if (!el) return '';
    const aria = norm(el.getAttribute('aria-label'));
    if (aria) return aria;
    const clone = el.cloneNode(true);
    clone.querySelectorAll('[aria-hidden="true"], svg').forEach((n) => n.remove());
    const firstP = clone.querySelector('p');
    if (firstP) return norm(firstP.textContent);
    return norm(clone.textContent);
  };

  const getTabLabel = (el) => {
    if (!el) return '';
    const aria = norm(el.getAttribute('aria-label'));
    if (aria) return aria;
    const clone = el.cloneNode(true);
    clone.querySelectorAll('[aria-hidden="true"], svg').forEach((n) => n.remove());
    return norm(clone.textContent);
  };

  const getSubtitle = (el) => {
    const clone = el.cloneNode(true);
    clone.querySelectorAll('[aria-hidden="true"], svg').forEach((n) => n.remove());
    const ps = Array.from(clone.querySelectorAll('p'))
      .map((p) => norm(p.textContent))
      .filter(Boolean);
    return ps.length >= 2 ? ps.slice(1).join(' ') : '';
  };

  const getContentText = (root = getContentRoot()) => {
    const parts = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const p = node.parentElement;
      if (!p || isInChrome(p) || !isVisible(p)) continue;
      if (p.closest('a[target="_blank"], [aria-hidden="true"]')) continue;
      const t = norm(node.nodeValue);
      if (t) parts.push(t);
    }
    return parts.join(' ').slice(0, 2000);
  };

  const dumpDiag = (label, el = getContentRoot()) => {
    const html = (el?.outerHTML || '').replace(/\s+/g, ' ').slice(0, 900);
    console.warn(`[DIAG] ${label}\nURL: ${location.href}\nHTML: ${html}`);
  };

  const waitUntil = async (fn, timeoutMs = NAV_WAIT_MS, intervalMs = 150) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (isStopped()) return false;
      const res = fn(Date.now() - start);
      if (res) return res;
      await sleep(intervalMs);
    }
    return false;
  };

  const findBackButton = (root = getContentRoot()) => {
    const els = Array.from(
      root.querySelectorAll('a, button, [role="button"], [role="link"]')
    );
    return els.find((el) => isVisible(el) && !isInChrome(el) && isBackLink(el)) || null;
  };

  // Layer 2 tab buttons inside [role="tablist"] (empty tabpanel divs are ignored)
  const getLayer2Tabs = (root = getContentRoot()) => {
    const tabs = Array.from(root.querySelectorAll('[role="tablist"] [role="tab"]')).filter(
      (el) =>
        isVisible(el) &&
        !isInChrome(el) &&
        !el.disabled &&
        el.getAttribute('aria-disabled') !== 'true'
    );
    const seen = new Set();
    return tabs
      .map((el, index) => {
        const label = getTabLabel(el);
        return {
          el,
          index,
          label,
          key: normKey(label),
          selected: el.getAttribute('aria-selected') === 'true',
        };
      })
      .filter((t) => {
        if (!t.label || seen.has(t.key)) return false;
        seen.add(t.key);
        return true;
      });
  };

  // Strict Layer 1 links: /notification-categories/<slug>/ (excludes Back links)
  const getLayer1Links = (root = getContentRoot()) => {
    const links = Array.from(
      root.querySelectorAll('a[href*="/mypreferences/d/notification-categories/"]')
    ).filter(
      (a) =>
        !isInChrome(a) &&
        !isNavOrFooterLink(a) &&
        !isBackLink(a) &&
        !/\/notification-subcategories\//i.test(a.getAttribute('href') || '') &&
        isVisible(a)
    );

    const seen = new Set();
    return links
      .map((el) => {
        const href = el.getAttribute('href') || '';
        return { el, href, path: normPath(href), title: getCleanLabel(el) };
      })
      .filter((r) => {
        if (!r.title || !r.path || seen.has(r.path)) return false;
        seen.add(r.path);
        return true;
      });
  };

  // Strict Layer 2 links: /notification-subcategories/<slug>/ (never matches loading/random elements)
  const getExactLayer2Links = (root = getContentRoot()) => {
    const links = Array.from(
      root.querySelectorAll('a[href*="/mypreferences/d/notification-subcategories/"]')
    ).filter((a) => !isInChrome(a) && !isBackLink(a) && isVisible(a));

    const seen = new Set();
    return links
      .map((el) => {
        const href = el.getAttribute('href') || '';
        return {
          el,
          href,
          path: normPath(href),
          title: getCleanLabel(el),
          subtitle: getSubtitle(el),
          isExact: true,
        };
      })
      .filter((r) => {
        if (!r.title || !r.path || seen.has(r.path)) return false;
        seen.add(r.path);
        return true;
      });
  };

  const getFallbackLayer2Links = (root = getContentRoot()) => {
    const backBtn = findBackButton(root);
    let links = Array.from(
      root.querySelectorAll('a, button, [role="link"], [role="button"]')
    ).filter((el) => {
      if (!isVisible(el) || isInChrome(el) || isNavOrFooterLink(el) || isBackLink(el)) {
        return false;
      }
      if (el.matches('[role="tab"]') || el.closest('[role="tablist"]')) return false;
      if (el === backBtn || (backBtn && backBtn.contains(el))) return false;
      const href = el.getAttribute('href') || '';
      if (/\/mypreferences\/d\/(categories|notification-categories)\//i.test(href)) {
        return false;
      }
      return (
        !el.matches('[role="switch"], input[type="checkbox"], [aria-checked]') &&
        !el.querySelector('[role="switch"], input[type="checkbox"]')
      );
    });
    links = links.filter((el) => !links.some((o) => o !== el && o.contains(el)));

    const seen = new Set();
    return links
      .map((el) => {
        const href = el.getAttribute('href') || '';
        const title = getCleanLabel(el);
        return {
          el,
          href,
          path: href ? normPath(href) : title.toLowerCase(),
          title,
          subtitle: getSubtitle(el),
          isExact: false,
        };
      })
      .filter((r) => {
        if (!r.title || seen.has(r.path)) return false;
        seen.add(r.path);
        return true;
      });
  };

  const getLayer2Links = (root = getContentRoot()) => {
    const exact = getExactLayer2Links(root);
    if (exact.length > 0) return exact;
    if (getToggles(root).length > 0 || CHOOSE_WHERE_RE.test(getContentText(root))) return [];
    return getFallbackLayer2Links(root);
  };

  const matchRow = (candidate, target) => {
    if (!candidate || !target) return false;
    if (target.isExact && candidate.isExact) return candidate.path === target.path;
    return (
      (target.path && candidate.path === target.path) ||
      (target.title && candidate.title.toLowerCase() === target.title.toLowerCase())
    );
  };

  const isToggleAccessible = (el) => {
    if (!el || !el.isConnected || isInChrome(el)) return false;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    if (isVisible(el)) return true;
    const lbl =
      (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ||
      el.closest('label');
    return Boolean((lbl && isVisible(lbl)) || (el.parentElement && isVisible(el.parentElement)));
  };

  const getToggles = (root = getContentRoot()) => {
    const candidates = Array.from(
      root.querySelectorAll('input[type="checkbox"], [role="switch"], [aria-checked]')
    ).filter((el) => {
      if (
        el.hasAttribute('aria-checked') &&
        !el.matches('input[type="checkbox"], [role="switch"]') &&
        el.matches('[role="radio"], [role="menuitemradio"], [role="menuitemcheckbox"]')
      ) {
        return false;
      }
      return isToggleAccessible(el);
    });
    return candidates.filter(
      (el) => !candidates.some((other) => other !== el && el.contains(other))
    );
  };

  const isOn = (el) => {
    if (!el) return false;
    return el.matches('input[type="checkbox"]')
      ? Boolean(el.checked)
      : el.getAttribute('aria-checked') === 'true';
  };

  const detectLayer = () => {
    const path = normPath(location.href);
    if (/\/mypreferences\/d\/notification-subcategories\//i.test(path)) return 3;
    if (/\/mypreferences\/d\/notification-categories\//i.test(path)) return 2;
    if (/\/mypreferences\/d\/categories\/notifications$/i.test(path)) return 1;

    const root = getContentRoot();
    const backHref = findBackButton(root)?.getAttribute('href') || '';
    if (getToggles(root).length > 0 || CHOOSE_WHERE_RE.test(getContentText(root)) || /\/notification-categories\//i.test(backHref)) {
      return 3;
    }
    if (getExactLayer2Links(root).length > 0 || getLayer2Tabs(root).length > 0 || /\/categories\/notifications/i.test(backHref)) {
      return 2;
    }
    if (getLayer1Links(root).length > 0 && !findBackButton(root)) return 1;
    return 0;
  };

  const findToggleStatusText = (el) => {
    const container =
      el?.parentElement?.parentElement || el?.closest('[componentkey]') || el?.parentElement;
    if (!container) return '';
    const span = Array.from(container.querySelectorAll('span')).find((s) =>
      /^(on|off)$/i.test(norm(s.textContent))
    );
    return span ? norm(span.textContent) : '';
  };

  const snapshotToggle = (el) => {
    const compWrap = el.closest('[componentkey]');
    return {
      el,
      id: el.id || '',
      ariaLabel: norm(el.getAttribute('aria-label')),
      componentKey: compWrap?.getAttribute('componentkey') || '',
    };
  };

  const refindToggle = (info) => {
    const root = getContentRoot();
    if (info.componentKey) {
      const wrap = Array.from(root.querySelectorAll('[componentkey]')).find(
        (n) => n.getAttribute('componentkey') === info.componentKey
      );
      const t = wrap && getToggles(wrap)[0];
      if (t) return t;
    }
    if (info.id) {
      const byId = document.getElementById(info.id);
      if (byId && root.contains(byId)) return byId;
    }
    if (info.ariaLabel) {
      return (
        getToggles(root).find((t) => norm(t.getAttribute('aria-label')) === info.ariaLabel) ||
        null
      );
    }
    return info.el && info.el.isConnected ? info.el : null;
  };

  const getDirectLabel = (el) => {
    const parts = [];
    if (el.getAttribute('aria-label')) parts.push(el.getAttribute('aria-label'));
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      lb.split(/\s+/).forEach((id) => {
        const ref = document.getElementById(id);
        if (ref) parts.push(ref.textContent || '');
      });
    }
    if (el.id) {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl) parts.push(lbl.textContent || '');
    }
    return norm(parts.join(' '));
  };

  const getEnclosingRowText = (el) => {
    const bestRow = el.closest('[componentkey]') || el.parentElement;
    if (!bestRow) return '';
    const clone = bestRow.cloneNode(true);
    clone.querySelectorAll('[aria-hidden="true"], svg').forEach((n) => n.remove());
    const ps = Array.from(clone.querySelectorAll('p'))
      .map((p) => norm(p.textContent))
      .filter(Boolean);
    return ps[0] || norm(clone.textContent).slice(0, 120);
  };

  const classifyEmailToggle = (el) => {
    const direct = getDirectLabel(el);
    const label = direct || getEnclosingRowText(el) || '(unlabeled)';

    if (OTHER_CHANNEL_RE.test(label) && EMAIL_RE.test(label)) {
      return { match: false, combined: true, label };
    }
    if (OTHER_CHANNEL_RE.test(label)) {
      return { match: false, combined: false, label };
    }
    if (EMAIL_RE.test(label)) {
      return { match: true, combined: false, label };
    }
    return { match: false, combined: false, label };
  };

  const turnOffToggle = async (info) => {
    const el = refindToggle(info);
    if (!el) return { ok: false, reason: 'switch disappeared before click' };
    if (!isOn(el)) return { ok: true, reason: 'already off' };

    el.scrollIntoView({ block: 'center' });
    await sleep(150);
    el.click();

    let turnedOffSeen = await waitUntil(() => {
      const fresh = refindToggle(info);
      return fresh && !isOn(fresh);
    }, 2200, 150);

    if (!turnedOffSeen) {
      const fresh = refindToggle(info);
      const sibling = fresh?.nextElementSibling;
      if (fresh && isOn(fresh) && sibling) {
        console.log(`  [RETRY] Clicking visual switch for "${info.ariaLabel || info.id}"`);
        sibling.click();
        turnedOffSeen = await waitUntil(() => {
          const check = refindToggle(info);
          return check && !isOn(check);
        }, TOGGLE_CONFIRM_MS, 150);
      }
    }

    if (!turnedOffSeen) {
      const fresh = refindToggle(info);
      return {
        ok: false,
        reason: `still ON (checked=${fresh ? isOn(fresh) : 'missing'}, status="${findToggleStatusText(fresh)}")`,
      };
    }

    await sleep(300);
    const finalEl = refindToggle(info);
    if (finalEl && isOn(finalEl)) {
      return { ok: false, reason: 'reverted back to ON' };
    }
    return { ok: true, reason: `status="${findToggleStatusText(finalEl) || 'off'}"` };
  };

  const processToggles = async (catName, itemName) => {
    const root = getContentRoot();
    const toggles = getToggles(root);
    const radios = root.querySelectorAll('input[type="radio"]').length;
    const selects = root.querySelectorAll('select').length;

    console.log(
      `  [Layer 3] ${catName} > ${itemName}: found ${toggles.length} switch(es), ${radios} radio(s), ${selects} select(s).`
    );

    if (radios > 0 || selects > 0) {
      summary.push({
        category: catName,
        item: itemName,
        label: `${radios} radio / ${selects} select`,
        action: 'Check manually',
      });
    }

    if (toggles.length === 0) {
      if (CHOOSE_WHERE_RE.test(getContentText(root))) {
        dumpDiag(`No switch elements detected on Layer 3: ${catName} > ${itemName}`);
        summary.push({
          category: catName,
          item: itemName,
          label: 'Unrecognized switch',
          action: 'Check [DIAG]',
        });
      }
      return;
    }

    const targets = toggles.map((el) => {
      const info = snapshotToggle(el);
      const cls = classifyEmailToggle(el);
      return { info, ...cls, initiallyOn: isOn(el) };
    });

    for (const t of targets) {
      if (isStopped()) return;
      if (t.combined && t.initiallyOn) {
        console.warn(`  [MANUAL CHECK] Combined channel toggle left alone: ${catName} > ${itemName} -> "${t.label}"`);
        summary.push({ category: catName, item: itemName, label: t.label, action: 'Manual check (combined)' });
        continue;
      }
      if (!t.match) {
        console.log(`  [SKIP] "${t.label}" (${t.initiallyOn ? 'ON' : 'OFF'})`);
        continue;
      }
      if (!t.initiallyOn) {
        console.log(`  [ALREADY OFF] "${t.label}"`);
        continue;
      }

      matched++;
      if (DRY_RUN) {
        console.log(`  [DRY RUN] Would turn OFF: ${catName} > ${itemName} -> "${t.label}"`);
        summary.push({ category: catName, item: itemName, label: t.label, action: 'Would turn OFF' });
      } else {
        const res = await turnOffToggle(t.info);
        if (res.ok) {
          turnedOff++;
          console.log(`  [OFF] ${catName} > ${itemName} -> "${t.label}" (${res.reason})`);
          summary.push({ category: catName, item: itemName, label: t.label, action: 'Turned OFF' });
        } else {
          failed++;
          console.warn(`  [FAILED] ${catName} > ${itemName} -> "${t.label}" (${res.reason})`);
          summary.push({ category: catName, item: itemName, label: t.label, action: `FAILED: ${res.reason}` });
        }
      }
    }
  };

  const layer2DefinitelyHasNoEmail = (subtitle) => {
    const s = norm(subtitle);
    if (!s) return false;
    if (EMAIL_RE.test(s)) return false;
    return NON_EMAIL_ONLY_SUBTITLE_RE.test(s) || /^(off|muted|none)$/i.test(s);
  };

  const waitForRow = async (getListFn, targetRow, timeoutMs = NAV_WAIT_MS) => {
    let lastScrollStep = 0;
    const found = await waitUntil((elapsed) => {
      const list = getListFn(elapsed);
      const hit = list.find((r) => matchRow(r, targetRow));
      if (hit) return hit;

      // Gentle scroll nudge if rows are present but target might be virtualized offscreen
      if (list.length > 0 && elapsed > 2000 && elapsed - lastScrollStep > 1200) {
        lastScrollStep = elapsed;
        const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        if (window.scrollY < maxY - 20) {
          window.scrollBy(0, 450);
        } else {
          window.scrollTo(0, 0);
        }
      }
      return false;
    }, timeoutMs, 200);
    return found || null;
  };

  const waitForLayer2 = async () => {
    const ok = await waitUntil((elapsed) => {
      const path = normPath(location.href);
      if (!/\/mypreferences\/d\/notification-categories\//i.test(path)) return false;
      if (getLayer1Links().length > 0) return false;
      if (getExactLayer2Links().length > 0) return true;
      const root = getContentRoot();
      if (getToggles(root).length > 0 || CHOOSE_WHERE_RE.test(getContentText(root))) return true;
      return elapsed > 3500 && (getLayer2Tabs(root).length > 0 || getFallbackLayer2Links(root).length > 0);
    });
    if (ok) await sleep(SETTLE_MS);
    return ok;
  };

  const waitForLayer3 = async (prevPath, prevText) => {
    const ok = await waitUntil((elapsed) => {
      const curPath = normPath(location.href);
      const isSubUrl = /\/mypreferences\/d\/notification-subcategories\//i.test(curPath);
      if (!isSubUrl && curPath === prevPath) return false;
      if (getExactLayer2Links().length > 0) return false;
      const root = getContentRoot();
      if (
        getToggles(root).length > 0 ||
        root.querySelectorAll('input[type="radio"], select').length > 0
      ) {
        return true;
      }
      return (
        elapsed > 3500 &&
        getContentText(root) !== prevText &&
        (CHOOSE_WHERE_RE.test(getContentText(root)) || Boolean(findBackButton(root)))
      );
    });
    if (ok) await sleep(SETTLE_MS);
    return ok;
  };

  const navigateBack = async (isTargetReadyFn, label) => {
    const prevPath = normPath(location.href);
    const btn = findBackButton();
    if (btn) {
      btn.scrollIntoView({ block: 'center' });
      btn.click();
    } else {
      window.history.back();
    }

    let ok = await waitUntil(isTargetReadyFn, 4000, 150);
    if (!ok) {
      // Only trigger browser history.back() if the click did not even change the URL
      if (normPath(location.href) === prevPath) {
        console.log(`  [RETRY BACK] URL unchanged after clicking Back; calling history.back()`);
        window.history.back();
      }
      ok = await waitUntil(isTargetReadyFn, 6000, 150);
    }

    if (ok) {
      await sleep(SETTLE_MS);
      return true;
    }
    dumpDiag(`Failed going back to ${label}`);
    return false;
  };

  const goBackToLayer1 = (nextCat) =>
    navigateBack((elapsed) => {
      const path = normPath(location.href);
      if (path !== '/mypreferences/d/categories/notifications') return false;
      const cats = getLayer1Links();
      if (cats.length === 0) return false;
      if (!nextCat || elapsed > 2500) return true;
      return cats.some((c) => matchRow(c, nextCat));
    }, 'Layer 1');

  const goBackToLayer2 = (l2Path, catName, nextRow, activeTab = null) =>
    navigateBack((elapsed) => {
      const path = normPath(location.href);
      const onCatPage =
        path === l2Path ||
        (/\/mypreferences\/d\/notification-categories\//i.test(path) &&
          !/\/notification-subcategories\//i.test(path));
      if (!onCatPage) return false;

      if (activeTab) {
        const tabs = getLayer2Tabs();
        if (tabs.length === 0) return false;
        const curTab = tabs.find((t) => t.key === activeTab.key);
        // If LinkedIn reset back to Tab 1, return immediately once content mounts so ensureLayer2Tab re-clicks Tab 2
        if (curTab && !curTab.selected) {
          return (
            getExactLayer2Links().length > 0 ||
            getToggles().length > 0 ||
            elapsed > 1500
          );
        }
      }

      const exact = getExactLayer2Links();
      if (exact.length > 0) {
        if (!nextRow || elapsed > 2500) return true;
        return exact.some((r) => matchRow(r, nextRow));
      }
      return elapsed > 3500 && getFallbackLayer2Links().length > 0;
    }, `Layer 2 "${catName}"`);

  const getLayer2Snapshot = (root = getContentRoot()) => {
    const toggleLabels = getToggles(root)
      .map((el) => getDirectLabel(el) || el.id || '')
      .join('|');
    const linkKeys = getExactLayer2Links(root)
      .map((r) => r.path)
      .join('|');
    return `${toggleLabels}||${linkKeys}`;
  };

  const ensureLayer2Tab = async (tab) => {
    const findTab = () => getLayer2Tabs().find((t) => t.key === tab.key);
    const hasLayer2Content = () =>
      getExactLayer2Links().length > 0 ||
      getToggles().length > 0 ||
      CHOOSE_WHERE_RE.test(getContentText());

    let fresh = await waitUntil(() => findTab(), NAV_WAIT_MS, 150);
    if (!fresh) return false;

    if (fresh.selected) {
      await waitUntil(hasLayer2Content, 3000, 150);
      await sleep(200);
      return true;
    }

    // Ensure current tab content is mounted before snapshotting so we detect the real swap
    await waitUntil(hasLayer2Content, 3000, 100);

    for (let attempt = 1; attempt <= 2; attempt++) {
      if (isStopped()) return false;
      fresh = findTab();
      if (!fresh) return false;
      if (fresh.selected) {
        await waitUntil(hasLayer2Content, 3000, 150);
        await sleep(250);
        return true;
      }

      const beforeSnap = getLayer2Snapshot();
      fresh.el.scrollIntoView({ block: 'center' });
      await sleep(120);
      fresh.el.click();

      const swapped = await waitUntil((elapsed) => {
        const cur = findTab();
        if (!cur || !cur.selected) return false;
        return getLayer2Snapshot() !== beforeSnap && (hasLayer2Content() || elapsed > 2000);
      }, attempt === 1 ? 3500 : NAV_WAIT_MS, 150);

      if (swapped) {
        await sleep(SETTLE_MS);
        return true;
      }
      if (attempt === 1) {
        console.log(`  [RETRY TAB] Retrying click on tab "${tab.label}"`);
      }
    }
    return false;
  };

  const processLayer2View = async (catName, l2Path, activeTab = null) => {
    const directToggles = getToggles();
    const subRows = getLayer2Links();

    if (directToggles.length > 0) {
      await processToggles(catName, '(direct)');
      if (subRows.length === 0) return;
    }

    if (subRows.length === 0) {
      if (CHOOSE_WHERE_RE.test(getContentText())) {
        await processToggles(catName, '(direct)');
      } else {
        dumpDiag(`No Layer 2 rows or toggles found in "${catName}"`);
      }
      return;
    }

    const toVisit = subRows.filter(
      (r) => !SKIP_NON_EMAIL_SUBTITLES || !layer2DefinitelyHasNoEmail(r.subtitle)
    );

    console.log(
      `  [Layer 2] "${catName}": ${subRows.length} row(s), visiting ${toVisit.length} (${toVisit.map((r) => r.title).join(', ') || 'none'})`
    );

    for (let i = 0; i < toVisit.length; i++) {
      const row = toVisit[i];
      if (isStopped()) return;
      if (!/\/mypreferences\//i.test(location.pathname)) {
        throw new Error(`Left LinkedIn preferences (${location.href}) — stopping safely.`);
      }

      if (activeTab) {
        const tabOk = await ensureLayer2Tab(activeTab);
        if (!tabOk) {
          dumpDiag(`Could not re-select tab "${activeTab.label}" in "${catName}"`);
          return;
        }
      }

      const target = await waitForRow(
        (elapsed) => {
          const exact = getExactLayer2Links();
          if (exact.length > 0) return exact;
          return row.isExact || elapsed < 3000 ? [] : getFallbackLayer2Links();
        },
        row,
        NAV_WAIT_MS
      );

      if (!target) {
        const seen = getExactLayer2Links().map((r) => `${r.title} (${r.path})`);
        console.warn(
          `  Could not re-find Layer 2 row: "${row.title}" (${row.path})\n  URL: ${location.href}\n  Currently visible (${seen.length}):`,
          seen
        );
        continue;
      }

      const prevPath = normPath(location.href);
      const prevText = getContentText();
      target.el.scrollIntoView({ block: 'center' });
      await sleep(120);
      target.el.click();

      const moved = await waitForLayer3(prevPath, prevText);
      if (!moved) {
        dumpDiag(`Layer 3 did not finish loading for "${row.title}"`);
        if (/\/notification-subcategories\//i.test(location.pathname)) {
          await goBackToLayer2(l2Path, catName, toVisit[i + 1] || null, activeTab);
        }
        continue;
      }

      await processToggles(catName, row.title);

      const okBack = await goBackToLayer2(l2Path, catName, toVisit[i + 1] || null, activeTab);
      if (!okBack) {
        window.__STOP_LI = true;
        return;
      }
    }
  };

  const processLayer2Or3 = async (catName) => {
    const l2Path = normPath(location.href);
    const tabs = getLayer2Tabs();

    if (tabs.length > 0) {
      console.log(
        `  [Tabs] "${catName}": found ${tabs.length} tab(s): ${tabs.map((t) => t.label).join(' | ')}`
      );
      for (const tab of tabs) {
        if (isStopped()) return;
        const tabOk = await ensureLayer2Tab(tab);
        if (!tabOk) {
          dumpDiag(`Tab "${tab.label}" did not load in "${catName}"`);
          continue;
        }
        await processLayer2View(`${catName} [${tab.label}]`, l2Path, tab);
      }
      return;
    }

    await processLayer2View(catName, l2Path, null);
  };

  // === RUN ===
  try {
    const layer = detectLayer();
    console.log(`Detected Layer ${layer} at ${location.href} | DRY_RUN=${DRY_RUN}`);

    if (layer === 1) {
      const allCats = getLayer1Links();
      console.log(`Found ${allCats.length} categories:`, allCats.map((c) => c.title));

      const cats = allCats.filter(
        (c) =>
          ONLY_CATEGORIES.length === 0 ||
          ONLY_CATEGORIES.some((f) => {
            const q = f.toLowerCase();
            return c.title.toLowerCase().includes(q) || c.path.includes(q.replace(/\s+/g, '-'));
          })
      );

      if (cats.length === 0) {
        console.warn('No categories matched ONLY_CATEGORIES:', ONLY_CATEGORIES);
      }

      for (let i = 0; i < cats.length; i++) {
        const cat = cats[i];
        if (isStopped()) break;
        if (!/\/mypreferences\//i.test(location.pathname)) {
          throw new Error(`Left LinkedIn preferences (${location.href}) — stopping safely.`);
        }

        const target = await waitForRow(() => getLayer1Links(), cat, NAV_WAIT_MS);
        if (!target) {
          console.warn(
            `Could not re-find Layer 1 link: "${cat.title}" (${cat.path}) | URL: ${location.href}`
          );
          continue;
        }

        console.log(`\n=== Entering: ${cat.title} ===`);
        target.el.scrollIntoView({ block: 'center' });
        await sleep(120);
        target.el.click();

        const moved = await waitForLayer2();
        if (!moved) {
          dumpDiag(`Layer 2 did not finish loading for "${cat.title}"`);
          if (detectLayer() !== 1) await goBackToLayer1(cats[i + 1] || null);
          continue;
        }

        await processLayer2Or3(cat.title);
        if (isStopped()) break;

        const okBack = await goBackToLayer1(cats[i + 1] || null);
        if (!okBack) break;
      }
    } else if (layer === 2) {
      await processLayer2Or3('Current category');
    } else if (layer === 3) {
      await processToggles('Current category', '(current)');
    } else {
      dumpDiag('Unrecognized LinkedIn notification page');
    }
  } catch (err) {
    console.error('Stopped with error:', err.message);
  }

  console.log(`\nDone (DRY_RUN=${DRY_RUN}): matched=${matched}, turnedOff=${turnedOff}, failed=${failed}`);
  if (summary.length > 0) console.table(summary);
})();
