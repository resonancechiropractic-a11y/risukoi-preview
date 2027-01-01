(() => {
  const toastEl = document.getElementById("toast");

  const SYNC_API_URL = "https://script.google.com/macros/s/AKfycbz-qXq-IpG_E3o1rmPXk2X1Ei5bJmaZRomYyJRw6rN4GB4DFh1sW-zWjhXkXyq6dZ-l/exec";
  let projects = [];
  let sharedState = {};
  let localServerAvailable = false;

  const shortSection = {
    id: "short",
    listEl: document.getElementById("project-list"),
    countEl: document.getElementById("project-count"),
    detailEl: document.getElementById("project-detail"),
    filterHostId: "project-filter-bar",
    items: [],
    activeIndex: 0,
    activeVariant: 0,
    activeFilter: "all",
    emptyMsg: "まだショート動画が登録されていません。",
  };

  const longSection = {
    id: "long",
    listEl: document.getElementById("long-project-list"),
    countEl: document.getElementById("long-project-count"),
    detailEl: document.getElementById("long-project-detail"),
    filterHostId: "long-project-filter-bar",
    items: [],
    activeIndex: 0,
    activeVariant: 0,
    activeFilter: "all",
    emptyMsg: "長尺動画（16:9・夜更かし読書会）はまだ登録されていません。作成されるとここに横長プレイヤーで表示されます。",
  };

  function isLongProject(project) {
    if (!project) return false;
    return project.format === "long" || String(project.aspectRatio || "").includes("16:9");
  }

  function isPosted(project) {
    if (!project || !project.id) return false;
    if (project.posted === true) return true;
    const postRec = sharedState[`__posted__${project.id}`];
    return Boolean(postRec && postRec.decision === "posted");
  }

  function getDecision(id) {
    if (sharedState[id] && sharedState[id].decision !== undefined) {
      return sharedState[id].decision;
    }
    try {
      const local = localStorage.getItem(`risukoi-decision-${id}`);
      if (local) return local;
    } catch (_) {}
    const proj = projects.find((p) => p.id === id);
    return (proj && proj.decision) ? proj.decision : "";
  }

  function syncToCloud(id, decisionVal, memoVal) {
    if (!SYNC_API_URL) return Promise.resolve();
    const payload = { project_id: id };
    if (decisionVal !== undefined) payload.decision = decisionVal;
    if (memoVal !== undefined) payload.memo = memoVal;
    return fetch(SYNC_API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }

  function setDecision(id, val) {
    sharedState[id] = Object.assign({}, sharedState[id] || {}, { decision: val || "" });
    try {
      if (val) localStorage.setItem(`risukoi-decision-${id}`, val);
      else localStorage.removeItem(`risukoi-decision-${id}`);
    } catch (_) {}
    syncToCloud(id, val || "", undefined);
  }

  function decisionLabel(val) {
    if (val === "adopted") return "✅ 採用";
    if (val === "hold") return "⏳ 保留";
    if (val === "rejected") return "🗑 不採用";
    return "未判定";
  }
  let toastTimer = null;

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2600);
  }

  async function copyText(text, label) {
    if (!text) {
      showToast("コピーする内容がありません");
      return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.left = "-9999px";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      showToast(`${label}をコピーしました`);
    } catch (err) {
      showToast("コピーに失敗しました。手動で選択してコピーしてください");
    }
  }

  async function shareVideoToCameraRoll(variant, projectTitle, buttonEl) {
    if (!variant || !variant.videoPath) {
      showToast("まだ動画ファイルが登録されていません");
      return;
    }

    if (!navigator.share) {
      showToast("このブラウザは共有保存に非対応です。『直接ダウンロード』をご利用ください");
      return;
    }

    const originalText = buttonEl.textContent;
    buttonEl.disabled = true;
    buttonEl.textContent = "動画を準備中...";

    try {
      const response = await fetch(variant.videoPath);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const blob = await response.blob();
      const fileName = variant.videoPath.split("/").pop() || "animal-anime.mp4";
      const file = new File([blob], fileName, { type: "video/mp4" });

      if (navigator.canShare && !navigator.canShare({ files: [file] })) {
        showToast("ファイル共有に非対応のため、下の『直接ダウンロード』をご利用ください");
        return;
      }

      await navigator.share({
        files: [file],
        title: `${projectTitle}（${variant.label}）`,
        text: "スマホ試写室からの動画ファイル"
      });
      showToast("共有メニューを開きました（『ビデオを保存』でカメラロールに入ります）");
    } catch (err) {
      if (err && err.name === "AbortError") {
        showToast("共有をキャンセルしました");
      } else {
        showToast("共有の準備に失敗しました。『直接ダウンロード』をお試しください");
      }
    } finally {
      buttonEl.disabled = false;
      buttonEl.textContent = originalText;
    }
  }

  function createEl(tag, className, textContent) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (typeof textContent === "string") el.textContent = textContent;
    return el;
  }

  function cleanDisplayTitle(rawTitle) {
    const raw = (rawTitle || "").trim();
    if (!raw) return "無題の動画";
    const bracketMatch = raw.match(/「([^」]+)」/);
    if (bracketMatch) return bracketMatch[1].trim();
    return raw
      .replace(/^[A-Za-z]\d+\s*/, "")
      .replace(/^第\d+話\s*/, "")
      .replace(/（[^）]*）/g, "")
      .trim() || raw;
  }

  function renderProjectList(sec = shortSection) {
    const listEl = sec.listEl;
    const countEl = sec.countEl;
    if (!listEl || !countEl) return;
    const items = sec.items;
    listEl.innerHTML = "";
    countEl.textContent = `${items.length}件`;

    // フィルター＆判定結果コピーバー（一覧の上に横並び配置）
    const filterHost = document.getElementById(sec.filterHostId);
    const filterBar = filterHost || createEl("div", "filter-bar");
    if (filterHost) filterHost.innerHTML = "";
    const counts = { all: items.length, pending: 0, adopted: 0, hold: 0, rejected: 0 };
    items.forEach((p) => {
      const d = getDecision(p.id);
      if (d === "adopted") counts.adopted += 1;
      else if (d === "hold") counts.hold += 1;
      else if (d === "rejected") counts.rejected += 1;
      else counts.pending += 1;
    });
    const filters = [
      { id: "all", label: `すべて（${counts.all}）` },
      { id: "pending", label: `未判定（${counts.pending}）` },
      { id: "adopted", label: `採用（${counts.adopted}）` },
      { id: "hold", label: `保留（${counts.hold}）` },
      { id: "rejected", label: `不採用（${counts.rejected}）` }
    ];
    filters.forEach((f) => {
      const fBtn = createEl("button", `filter-pill ${sec.activeFilter === f.id ? "is-active" : ""}`, f.label);
      fBtn.type = "button";
      fBtn.addEventListener("click", () => {
        sec.activeFilter = f.id;
        renderProjectList(sec);
      });
      filterBar.appendChild(fBtn);
    });
    const copySummaryBtn = createEl("button", "filter-pill filter-copy-btn", "📋 判定コピー");
    copySummaryBtn.type = "button";
    copySummaryBtn.addEventListener("click", () => {
      const lines = items.map((p) => {
        const d = getDecision(p.id);
        return `- [${p.id}] ${decisionLabel(d)} : ${p.title}`;
      });
      copyText("【試写室 判定まとめ】\n" + lines.join("\n"), "判定まとめ");
    });
    filterBar.appendChild(copySummaryBtn);
    if (!filterHost) listEl.appendChild(filterBar);

    items.forEach((project, idx) => {
      const dec = getDecision(project.id);
      if (sec.activeFilter === "pending" && dec) return;
      if (sec.activeFilter === "adopted" && dec !== "adopted") return;
      if (sec.activeFilter === "hold" && dec !== "hold") return;
      if (sec.activeFilter === "rejected" && dec !== "rejected") return;

      const btn = createEl("button", "project-item");
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", idx === sec.activeIndex ? "true" : "false");
      if (idx === sec.activeIndex) btn.classList.add("is-active");

      const meta = createEl("div", "project-item-meta");
      meta.appendChild(createEl("span", "", project.updatedAt || ""));

      const badgeText = dec ? decisionLabel(dec) : (project.status || "準備中");
      const status = createEl("span", `status-badge ${dec ? "is-" + dec : ""}`, badgeText);
      if (!dec && (project.status === "公開OK" || project.status === "完成")) {
        status.classList.add("is-ready");
      }
      meta.appendChild(status);

      const title = createEl("p", "project-item-title", cleanDisplayTitle(project.title));
      const variantCount = Array.isArray(project.variants) ? project.variants.length : 0;
      const sub = createEl(
        "p",
        "project-item-sub",
        `${project.aspectRatio || "9:16"} ・ ${variantCount}パターン`
      );

      btn.appendChild(meta);
      btn.appendChild(title);
      btn.appendChild(sub);

      btn.addEventListener("click", () => {
        sec.activeIndex = idx;
        sec.activeVariant = 0;
        renderProjectList(sec);
        renderDetail(sec);
      });

      listEl.appendChild(btn);
    });
  }

  function renderDetail(sec = shortSection) {
    const detailEl = sec.detailEl;
    if (!detailEl) return;
    detailEl.innerHTML = "";
    const project = sec.items[sec.activeIndex];
    if (!project) {
      const empty = createEl("div", "empty-state");
      empty.appendChild(createEl("p", "", sec.emptyMsg));
      detailEl.appendChild(empty);
      return;
    }

    const variants = Array.isArray(project.variants) ? project.variants : [];
    const currentVariant = variants[sec.activeVariant] || variants[0] || null;

    // 1. 作品ヘッダーカード
    const headerCard = createEl("div", "panel detail-header-card");
    const titleRow = createEl("div", "detail-title-row");
    titleRow.appendChild(createEl("h2", "detail-title", cleanDisplayTitle(project.title)));

    const statusBadge = createEl("span", "status-badge", project.status || "準備中");
    if (project.status === "公開OK" || project.status === "完成") {
      statusBadge.classList.add("is-ready");
    }
    titleRow.appendChild(statusBadge);
    headerCard.appendChild(titleRow);

    const tagRow = createEl("div", "tag-row");
    if (project.genre) tagRow.appendChild(createEl("span", "info-pill", project.genre));
    if (project.aspectRatio) tagRow.appendChild(createEl("span", "info-pill", `比率: ${project.aspectRatio}`));
    if (project.updatedAt) tagRow.appendChild(createEl("span", "info-pill", `更新: ${project.updatedAt}`));
    headerCard.appendChild(tagRow);
    detailEl.appendChild(headerCard);

    // 2. 動画プレーヤー＆複数案比較カード
    const playerCard = createEl("div", "panel");
    const playerHeader = createEl("div", "panel-header");
    playerHeader.appendChild(createEl("h2", "", "動画プレビュー＆複数案比較"));
    playerCard.appendChild(playerHeader);

    if (variants.length > 0) {
      const tabContainer = createEl("div", "variant-tabs");
      tabContainer.setAttribute("role", "tablist");

      variants.forEach((variant, vIdx) => {
        const tab = createEl("button", "variant-tab");
        tab.type = "button";
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-selected", vIdx === sec.activeVariant ? "true" : "false");
        if (vIdx === sec.activeVariant) tab.classList.add("is-active");

        tab.appendChild(document.createTextNode(variant.label || `案${vIdx + 1}`));
        if (variant.recommended) {
          tab.appendChild(createEl("span", "recommended-dot", "おすすめ"));
        }

        tab.addEventListener("click", () => {
          sec.activeVariant = vIdx;
          renderDetail(sec);
        });
        tabContainer.appendChild(tab);
      });
      playerCard.appendChild(tabContainer);
    }

    const isAudioOnly = !!(currentVariant && currentVariant.videoPath && /\.(mp3|wav|m4a)(\?|$)/i.test(currentVariant.videoPath));
    const isLandscape = (project.aspectRatio || "").includes("16:9");
    const stage = createEl("div", `video-stage ${isLandscape ? "is-landscape" : "is-portrait"}`);

    if (currentVariant && currentVariant.videoPath && isAudioOnly) {
      stage.style.minHeight = "180px";
      stage.style.padding = "24px 20px";
      stage.style.display = "flex";
      stage.style.flexDirection = "column";
      stage.style.alignItems = "center";
      stage.style.justifyContent = "center";
      stage.style.gap = "14px";
      stage.style.background = "linear-gradient(135deg, #2a1d35 0%, #1c1626 100%)";
      stage.style.color = "#f9f3e8";
      const badge = createEl("div", "", "🎧 動画制作前・音声チェック版（BGM・効果音入り）");
      badge.style.fontWeight = "700";
      badge.style.fontSize = "15px";
      badge.style.letterSpacing = "0.02em";
      stage.appendChild(badge);
      const audio = document.createElement("audio");
      audio.src = currentVariant.videoPath;
      audio.controls = true;
      audio.preload = "auto";
      audio.style.width = "100%";
      audio.style.maxWidth = "520px";
      stage.appendChild(audio);
    } else if (currentVariant && currentVariant.videoPath) {
      const video = document.createElement("video");
      video.src = currentVariant.videoPath.includes("#")
        ? currentVariant.videoPath
        : `${currentVariant.videoPath}#t=0.1`;
      video.controls = true;
      video.muted = false;
      video.defaultMuted = false;
      video.volume = 1.0;
      video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.setAttribute("webkit-playsinline", "");
      video.preload = "auto";
      video.addEventListener("play", () => {
        video.muted = false;
        if (video.volume === 0) video.volume = 1.0;
      });
      stage.appendChild(video);
    } else {
      const ph = createEl("div", "video-placeholder");
      ph.appendChild(createEl("strong", "", "動画ファイル未登録（プレビュー待機中）"));
      ph.appendChild(
        createEl(
          "p",
          "",
          "CapCutで書き出したMP4を最適化スクリプトに通すと、ここに動画が表示されます。"
        )
      );
      stage.appendChild(ph);
    }
    playerCard.appendChild(stage);

    if (currentVariant) {
      const specs = createEl("div", "variant-specs");
      if (currentVariant.voiceType) specs.appendChild(createEl("span", "spec-chip", `声・演出: ${currentVariant.voiceType}`));
      if (currentVariant.duration) specs.appendChild(createEl("span", "spec-chip", `尺: ${currentVariant.duration}`));
      if (currentVariant.fileSizeMb !== undefined && currentVariant.fileSizeMb !== null) {
        specs.appendChild(createEl("span", "spec-chip", `容量: ${currentVariant.fileSizeMb} MB`));
      }
      if (currentVariant.codec) specs.appendChild(createEl("span", "spec-chip", `形式: ${currentVariant.codec}`));
      playerCard.appendChild(specs);

      if (currentVariant.note) {
        playerCard.appendChild(createEl("p", "variant-note", currentVariant.note));
      }

      const actionGrid = createEl("div", "action-grid");

      const shareBtn = createEl("button", "btn btn-primary", "カメラロールに保存（共有）");
      shareBtn.type = "button";
      shareBtn.disabled = !currentVariant.videoPath;
      shareBtn.addEventListener("click", () => {
        shareVideoToCameraRoll(currentVariant, project.title || "動画", shareBtn);
      });
      actionGrid.appendChild(shareBtn);

      if (currentVariant.videoPath) {
        const dlLink = createEl("a", "btn btn-secondary", isAudioOnly ? "音声をダウンロード（MP3）" : "直接ダウンロード（MP4）");
        dlLink.href = currentVariant.videoPath;
        dlLink.download = currentVariant.videoPath.split("/").pop().split("?")[0] || (isAudioOnly ? "audio.mp3" : "video.mp4");
        actionGrid.appendChild(dlLink);
      } else {
        const dlBtn = createEl("button", "btn btn-secondary", "直接ダウンロード（MP4）");
        dlBtn.type = "button";
        dlBtn.disabled = true;
        actionGrid.appendChild(dlBtn);
      }

      playerCard.appendChild(actionGrid);
      playerCard.appendChild(
        createEl(
          "p",
          "share-hint",
          "iPhone/Androidでは「カメラロールに保存（共有）」から『ビデオを保存』を選ぶと写真アプリに入ります。"
        )
      );
    }
    detailEl.appendChild(playerCard);

    // 2.2 ① 採用・不採用の仕分けパネル
    const decisionCard = createEl("div", "panel");
    const decisionHeader = createEl("div", "panel-header");
    decisionHeader.appendChild(createEl("h2", "", "① 採用・不採用を選ぶ"));
    const curDec = getDecision(project.id);
    decisionHeader.appendChild(
      createEl("span", `status-badge ${curDec ? "is-" + curDec : ""}`, decisionLabel(curDec))
    );
    decisionCard.appendChild(decisionHeader);

    const decisionGrid = createEl("div", "decision-grid");
    const choices = [
      { val: "adopted", label: "✅ 採用する" },
      { val: "hold", label: "⏳ 保留" },
      { val: "rejected", label: "🗑 不採用" }
    ];
    choices.forEach((c) => {
      const dBtn = createEl(
        "button",
        `btn decision-btn ${curDec === c.val ? "is-selected-" + c.val : "btn-secondary"}`,
        c.label
      );
      dBtn.type = "button";
      dBtn.addEventListener("click", () => {
        setDecision(project.id, curDec === c.val ? "" : c.val);
        renderProjectList(sec);
        renderDetail(sec);
        showToast(`${c.label} に設定しました`);
      });
      decisionGrid.appendChild(dBtn);
    });
    decisionCard.appendChild(decisionGrid);
    detailEl.appendChild(decisionCard);

    // 2.5 音声で修正メモ＆コピーカード
    const feedbackCard = createEl("div", "panel");
    const feedbackHeader = createEl("div", "panel-header");
    feedbackHeader.appendChild(createEl("h2", "", "🎤 音声で修正メモ"));

    const micBtn = createEl("button", "btn btn-primary btn-small", "🎤 音声入力");
    micBtn.type = "button";
    feedbackHeader.appendChild(micBtn);
    feedbackCard.appendChild(feedbackHeader);

    const storageKey = `risukoi-feedback-${project.id || "default"}`;
    const textarea = document.createElement("textarea");
    textarea.className = "feedback-textarea";
    textarea.rows = 3;
    textarea.placeholder = "「🎤 音声入力」を押して話すか、ここへ直接入力してください（例：クロエの声をもう少し高くしたい）";
    try {
      textarea.value = localStorage.getItem(storageKey) || "";
    } catch (_) {}
    textarea.addEventListener("input", () => {
      try {
        localStorage.setItem(storageKey, textarea.value);
      } catch (_) {}
    });
    feedbackCard.appendChild(textarea);

    const feedbackActions = createEl("div", "feedback-actions");
    const copyFeedbackBtn = createEl("button", "btn btn-secondary btn-small", "📋 修正指示をコピー");
    copyFeedbackBtn.type = "button";
    copyFeedbackBtn.addEventListener("click", () => {
      const msg = textarea.value.trim();
      if (!msg) {
        showToast("修正メモが空です");
        return;
      }
      copyText(`[${project.id}] 修正指示：\n${msg}`, "修正指示");
    });

    const clearFeedbackBtn = createEl("button", "btn btn-secondary btn-small", "クリア");
    clearFeedbackBtn.type = "button";
    clearFeedbackBtn.addEventListener("click", () => {
      textarea.value = "";
      try {
        localStorage.removeItem(storageKey);
      } catch (_) {}
      showToast("メモをクリアしました");
    });
    feedbackActions.appendChild(copyFeedbackBtn);
    feedbackActions.appendChild(clearFeedbackBtn);
    feedbackCard.appendChild(feedbackActions);

    const micStatusEl = createEl("div", "mic-status");
    micStatusEl.style.cssText = "display:none;align-items:center;gap:8px;margin-bottom:8px;font-size:12px;color:#8a6a4b;";
    const micStatusText = createEl("span", "", "🎤 聞き取り中...");
    const micMeterWrap = createEl("div", "");
    micMeterWrap.style.cssText = "flex:1;height:6px;background:#efe6dc;border-radius:999px;overflow:hidden;max-width:160px;";
    const micMeterFill = createEl("div", "");
    micMeterFill.style.cssText = "height:100%;width:0%;background:#e06d3b;transition:width 60ms linear;";
    micMeterWrap.appendChild(micMeterFill);
    micStatusEl.appendChild(micStatusText);
    micStatusEl.appendChild(micMeterWrap);
    feedbackCard.insertBefore(micStatusEl, textarea);

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      micBtn.textContent = "🎤 キーボード音声可";
      micBtn.addEventListener("click", () => {
        textarea.focus();
        showToast("テキスト欄で Mac の音声入力（Fnキー2回押し）をご利用ください");
      });
    } else {
      let recognition = null;
      let wantListening = false;
      let baseText = "";
      let committedText = "";
      let mediaStream = null;
      let audioCtx = null;
      let meterRaf = null;

      const stopMeter = () => {
        if (meterRaf) {
          cancelAnimationFrame(meterRaf);
          meterRaf = null;
        }
        if (audioCtx) {
          audioCtx.close().catch(() => {});
          audioCtx = null;
        }
        if (mediaStream) {
          mediaStream.getTracks().forEach((t) => t.stop());
          mediaStream = null;
        }
        micMeterFill.style.width = "0%";
        micStatusEl.style.display = "none";
      };

      const startMeter = async () => {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return true;
        try {
          mediaStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true
            }
          });
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            audioCtx = new AC();
            const src = audioCtx.createMediaStreamSource(mediaStream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            src.connect(analyser);
            const buf = new Uint8Array(analyser.frequencyBinCount);
            const tick = () => {
              if (!wantListening) return;
              analyser.getByteTimeDomainData(buf);
              let sum = 0;
              for (let i = 0; i < buf.length; i++) {
                const v = (buf[i] - 128) / 128;
                sum += v * v;
              }
              const rms = Math.sqrt(sum / buf.length);
              const pct = Math.min(100, Math.round(rms * 420));
              micMeterFill.style.width = `${pct}%`;
              meterRaf = requestAnimationFrame(tick);
            };
            tick();
          }
          return true;
        } catch (err) {
          const name = (err && err.name) || "";
          if (name === "NotAllowedError" || name === "PermissionDeniedError") {
            showToast("ブラウザ／Macの『システム設定 → プライバシーとセキュリティ → マイク』でこのアプリをオンにしてください");
          } else if (name === "NotFoundError") {
            showToast("マイクが見つかりません。接続を確認してください");
          } else {
            showToast(`マイク起動エラー（${name || "unknown"}）。テキスト欄でMacの音声入力（Fn2回）が使えます`);
          }
          return false;
        }
      };

      const stopListening = () => {
        wantListening = false;
        if (recognition) {
          try { recognition.stop(); } catch (_) {}
          recognition = null;
        }
        stopMeter();
        micBtn.textContent = "🎤 音声入力";
        micBtn.classList.remove("is-recording");
      };

      const startRecognitionSession = () => {
        recognition = new SpeechRec();
        recognition.lang = "ja-JP";
        recognition.interimResults = true;
        recognition.continuous = true;
        recognition.maxAlternatives = 1;

        recognition.onstart = () => {
          micBtn.textContent = "⏹ 録音停止";
          micBtn.classList.add("is-recording");
          micStatusEl.style.display = "flex";
          micStatusText.textContent = "🎤 聞き取り中...（そのまま話してください）";
        };

        recognition.onresult = (event) => {
          let interim = "";
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const tr = event.results[i][0].transcript;
            if (event.results[i].isFinal) {
              committedText += (committedText ? "\n" : "") + tr.trim();
            } else {
              interim += tr;
            }
          }
          const combined = [baseText, committedText, interim.trim()].filter(Boolean).join("\n");
          textarea.value = combined;
          try {
            localStorage.setItem(storageKey, textarea.value);
          } catch (_) {}
          micStatusText.textContent = interim ? `🎤 認識中: ${interim.slice(0, 24)}...` : "🎤 聞き取り中...";
        };

        recognition.onerror = (event) => {
          const code = (event && event.error) || "unknown";
          if (code === "no-speech") {
            // 無音タイムアウトは止めずに自動再開
            return;
          }
          if (code === "aborted" && !wantListening) {
            return;
          }
          stopListening();
          if (code === "not-allowed" || code === "service-not-allowed") {
            showToast("マイク許可または音声認識サービスが拒否されました（Chromeで開くか、テキスト欄でMac音声入力 Fn2回 をお使いください）");
          } else if (code === "network") {
            textarea.focus();
            showToast("この内蔵ブラウザはWeb音声認識に非対応です。Chromeで開くか、このままテキスト欄でMacの音声入力（Fnキー2回押し）をお使いください！");
          } else if (code === "audio-capture") {
            showToast("マイクから音を拾えません。Macの入力デバイス設定を確認してください");
          } else {
            showToast(`音声認識エラー（${code}）。テキスト欄でMacの音声入力（Fn2回）が使えます`);
          }
        };

        recognition.onend = () => {
          if (wantListening) {
            // 連続認識が途切れたら自動で再開
            baseText = textarea.value.trim();
            committedText = "";
            setTimeout(() => {
              if (wantListening) {
                try {
                  startRecognitionSession();
                } catch (_) {
                  stopListening();
                }
              }
            }, 150);
          } else {
            stopMeter();
            micBtn.textContent = "🎤 音声入力";
            micBtn.classList.remove("is-recording");
          }
        };

        try {
          recognition.start();
        } catch (err) {
          stopListening();
          showToast("音声入力を開始できませんでした。テキスト欄でMacの音声入力（Fn2回）をお使いください");
        }
      };

      micBtn.addEventListener("click", async () => {
        if (wantListening) {
          stopListening();
          return;
        }
        wantListening = true;
        baseText = textarea.value.trim();
        committedText = "";
        const ok = await startMeter();
        if (!ok) {
          wantListening = false;
          return;
        }
        startRecognitionSession();
      });
    }

    detailEl.appendChild(feedbackCard);

    // 2.8 ③ 確定してSNSへ自動投稿パネル
    const publishCard = createEl("div", "panel");
    const pubHeader = createEl("div", "panel-header");
    pubHeader.appendChild(createEl("h2", "", "🚀 ③ 確定してSNSへ投稿する"));
    pubHeader.appendChild(
      createEl(
        "span",
        `status-badge ${localServerAvailable ? "is-ready" : ""}`,
        localServerAvailable ? "直接投稿OK" : "指示コピーモード"
      )
    );
    publishCard.appendChild(pubHeader);

    const pubOptions = createEl("div", "publish-options");
    const ytCheckLabel = createEl("label", "publish-check");
    const ytCheck = document.createElement("input");
    ytCheck.type = "checkbox";
    ytCheck.checked = true;
    ytCheckLabel.appendChild(ytCheck);
    ytCheckLabel.appendChild(document.createTextNode(" YouTube Shorts"));

    const igCheckLabel = createEl("label", "publish-check");
    const igCheck = document.createElement("input");
    igCheck.type = "checkbox";
    igCheck.checked = true;
    igCheckLabel.appendChild(igCheck);
    igCheckLabel.appendChild(document.createTextNode(" Instagram リール"));

    const privacySelect = document.createElement("select");
    privacySelect.className = "publish-select";
    const optPriv = document.createElement("option");
    optPriv.value = "private";
    optPriv.textContent = "YouTube：非公開（確認用）";
    const optPub = document.createElement("option");
    optPub.value = "public";
    optPub.textContent = "YouTube：公開（すぐ公開）";
    privacySelect.appendChild(optPriv);
    privacySelect.appendChild(optPub);

    pubOptions.appendChild(ytCheckLabel);
    pubOptions.appendChild(igCheckLabel);
    pubOptions.appendChild(privacySelect);
    publishCard.appendChild(pubOptions);

    const publishBtn = createEl(
      "button",
      "btn btn-primary publish-run-btn",
      localServerAvailable ? "🚀 確定して自動投稿を実行" : "📋 投稿指示をコピー（外出先用）"
    );
    publishBtn.type = "button";

    const pubResultEl = createEl("pre", "publish-result", "");
    pubResultEl.style.display = "none";

    publishBtn.addEventListener("click", async () => {
      const targets = [];
      if (ytCheck.checked) targets.push("youtube");
      if (igCheck.checked) targets.push("instagram");
      if (targets.length === 0) {
        showToast("投稿先を1つ以上選んでください");
        return;
      }

      if (!localServerAvailable) {
        const cmdText = `[${project.id}] 投稿確定！\n投稿先: ${targets.join(" + ")} / YouTube設定: ${privacySelect.value}\nこの内容で自動投稿を実行してください。`;
        copyText(cmdText, "投稿指示");
        return;
      }

      if (!window.confirm(`「${project.title}」を ${targets.join(" と ")} へ自動投稿しますか？`)) {
        return;
      }

      publishBtn.disabled = true;
      publishBtn.textContent = "⏳ 自動投稿を実行中...";
      pubResultEl.style.display = "block";
      pubResultEl.textContent = "送信中...（10〜40秒ほどかかります）";

      try {
        const res = await fetch("/api/publish", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            targets,
            privacy: privacySelect.value
          })
        });
        const data = await res.json();
        const lines = [];
        if (Array.isArray(data.logs)) lines.push(...data.logs);
        if (Array.isArray(data.errors)) lines.push(...data.errors);
        pubResultEl.textContent = lines.join("\n\n") || (data.ok ? "投稿完了しました！" : "エラーが発生しました");
        showToast(data.ok ? "自動投稿が完了しました！" : "一部エラーがあります");
      } catch (err) {
        pubResultEl.textContent = `通信エラー: ${err.message}`;
        showToast("サーバーとの通信に失敗しました");
      } finally {
        publishBtn.disabled = false;
        publishBtn.textContent = "🚀 確定して自動投稿を実行";
      }
    });

    publishCard.appendChild(publishBtn);
    publishCard.appendChild(pubResultEl);
    detailEl.appendChild(publishCard);

    // 3. SNS投稿文＆ハッシュタグ 1タップコピーカード
    const snsCard = createEl("div", "panel");
    const snsHeader = createEl("div", "panel-header");
    snsHeader.appendChild(createEl("h2", "", "SNS投稿文＆ハッシュタグ"));

    const deriveCleanSnsTitle = (p) => {
      if (p.sns && p.sns.youtubeTitle) {
        return p.sns.youtubeTitle.replace(/#[^\s#]+/g, "").trim();
      }
      return cleanDisplayTitle(p.title);
    };

    const deriveVoicevoxCredits = (variant) => {
      const vt = (variant && variant.voiceType) || "";
      if (!vt.includes("VOICEVOX")) return "";
      const known = [
        ["ブイブイ・コバコ", "VOICEVOX:ブイブイ・コバコ"],
        ["九州そら", "VOICEVOX:九州そら"],
        ["満別花丸", "VOICEVOX:満別花丸"],
        ["あんこもん", "VOICEVOX:あんこもん"],
        ["雨晴はう", "VOICEVOX:雨晴はう"],
        ["春歌ナナ", "VOICEVOX:春歌ナナ"],
        ["玄野武宏", "VOICEVOX:玄野武宏"],
        ["春日部つむぎ", "VOICEVOX:春日部つむぎ"],
        ["つむぎ", "VOICEVOX:春日部つむぎ"],
        ["冥鳴ひまり", "VOICEVOX:冥鳴ひまり"],
        ["もち子", "VOICEVOX:もち子さん"],
      ];
      const found = [];
      for (const [key, credit] of known) {
        if (vt.includes(key) && !found.includes(credit)) {
          found.push(credit);
        }
      }
      return found.length > 0 ? `声: ${found.join(" / ")}` : "";
    };

    const snsTitle = deriveCleanSnsTitle(project);
    const rawCaption = (project.sns && (project.sns.caption || project.sns.text)) || "";
    const cleanedCaption = rawCaption
      .replace(/『(?:りすこい|りす恋)[^』]*』\s*第\d+話[^。\n]*[。✨🌰]*/g, "")
      .replace(/^【[^】]+】\s*\n?/, "")
      .trim();
    const voiceCredit = deriveVoicevoxCredits(currentVariant);
    const snsCaption =
      voiceCredit && !cleanedCaption.includes("VOICEVOX:")
        ? [snsTitle, cleanedCaption, voiceCredit].filter(Boolean).join("\n\n")
        : [snsTitle, cleanedCaption].filter(Boolean).join("\n\n");
    const snsTags = (project.sns && project.sns.hashtags) || "";
    const combinedSns = [snsCaption, snsTags].filter(Boolean).join("\n\n");

    const copyAllBtn = createEl("button", "btn btn-primary btn-small", "すべてコピー");
    copyAllBtn.type = "button";
    copyAllBtn.addEventListener("click", () => copyText(combinedSns, "投稿文とハッシュタグ"));
    snsHeader.appendChild(copyAllBtn);
    snsCard.appendChild(snsHeader);

    const snsBlock = createEl("div", "sns-block");

    const ytTitleBox = createEl("div", "copy-box");
    const ytTitleHead = createEl("div", "copy-box-header");
    ytTitleHead.appendChild(createEl("span", "copy-box-label", "3SNS共通タイトル（YouTube・インスタ・TikTok／内部ID・タグなし）"));
    const copyYtBtn = createEl("button", "btn btn-secondary btn-small", "タイトルをコピー");
    copyYtBtn.type = "button";
    copyYtBtn.addEventListener("click", () => copyText(snsTitle, "3SNS共通タイトル"));
    ytTitleHead.appendChild(copyYtBtn);
    ytTitleBox.appendChild(ytTitleHead);
    ytTitleBox.appendChild(createEl("pre", "copy-text", snsTitle));
    snsBlock.appendChild(ytTitleBox);

    const captionBox = createEl("div", "copy-box");
    const captionBoxHead = createEl("div", "copy-box-header");
    captionBoxHead.appendChild(createEl("span", "copy-box-label", "投稿文（TikTok・インスタ・YouTube概要欄）"));
    const copyCapBtn = createEl("button", "btn btn-secondary btn-small", "投稿文をコピー");
    copyCapBtn.type = "button";
    copyCapBtn.addEventListener("click", () => copyText(snsCaption, "投稿文"));
    captionBoxHead.appendChild(copyCapBtn);
    captionBox.appendChild(captionBoxHead);
    captionBox.appendChild(createEl("pre", "copy-text", snsCaption || "（未入力）"));
    snsBlock.appendChild(captionBox);

    const tagBox = createEl("div", "copy-box");
    const tagBoxHead = createEl("div", "copy-box-header");
    tagBoxHead.appendChild(createEl("span", "copy-box-label", "ハッシュタグ"));
    const copyTagBtn = createEl("button", "btn btn-secondary btn-small", "タグをコピー");
    copyTagBtn.type = "button";
    copyTagBtn.addEventListener("click", () => copyText(snsTags, "ハッシュタグ"));
    tagBoxHead.appendChild(copyTagBtn);
    tagBox.appendChild(tagBoxHead);
    tagBox.appendChild(createEl("pre", "copy-text", snsTags || "（未入力）"));
    snsBlock.appendChild(tagBox);

    snsCard.appendChild(snsBlock);
    detailEl.appendChild(snsCard);

    // 4. 自動チェック結果＆制作メモカード
    const memoCard = createEl("div", "panel");
    const memoHeader = createEl("div", "panel-header");
    memoHeader.appendChild(createEl("h2", "", "チェック結果＆制作メモ"));
    memoCard.appendChild(memoHeader);

    if (Array.isArray(project.checks) && project.checks.length > 0) {
      const list = createEl("ul", "check-list");
      project.checks.forEach((chk) => {
        const li = createEl("li", "check-item");
        const mark = createEl("span", `check-mark ${chk.ok ? "is-ok" : ""}`, chk.ok ? "✓" : "・");
        li.appendChild(mark);
        li.appendChild(createEl("span", "", chk.label || ""));
        list.appendChild(li);
      });
      memoCard.appendChild(list);
    }

    if (project.memo) {
      const memoHeading = createEl("p", "copy-box-label", "制作メモ");
      memoHeading.style.margin = "14px 0 6px 0";
      memoCard.appendChild(memoHeading);
      memoCard.appendChild(createEl("p", "memo-text", project.memo));
    }

    detailEl.appendChild(memoCard);
  }

  async function init() {
    try {
      try {
        const hRes = await fetch("/api/health", { cache: "no-store" });
        if (hRes.ok) {
          const hData = await hRes.json();
          localServerAvailable = Boolean(hData && hData.ok);
        }
      } catch (_) {
        localServerAvailable = false;
      }
      const res = await fetch("./data/projects.json", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      projects = Array.isArray(data.projects) ? data.projects : [];
      if (SYNC_API_URL) {
        try {
          const sRes = await fetch(`${SYNC_API_URL}?t=${Date.now()}`, { cache: "no-store" });
          if (sRes.ok) {
            const sData = await sRes.json();
            if (sData && sData.ok && sData.decisions) {
              sharedState = sData.decisions;
            }
          }
        } catch (_) {}
        // 過去のローカル判定（localStorage）でクラウド未登録のものがあれば順番に自動同期
        const pendingSyncs = [];
        projects.forEach((p) => {
          const pid = p && p.id;
          if (!pid) return;
          const hasCloudDec = sharedState[pid] && sharedState[pid].decision !== undefined && sharedState[pid].decision !== "";
          const hasCloudMemo = sharedState[pid] && sharedState[pid].memo !== undefined && sharedState[pid].memo !== "";
          let localDec = "";
          let localMemo = "";
          try {
            localDec = localStorage.getItem(`risukoi-decision-${pid}`) || "";
            localMemo = localStorage.getItem(`risukoi-memo-${pid}`) || "";
          } catch (_) {}
          if ((!hasCloudDec && localDec) || (!hasCloudMemo && localMemo)) {
            sharedState[pid] = Object.assign({}, sharedState[pid] || {}, {
              decision: hasCloudDec ? sharedState[pid].decision : localDec,
              memo: hasCloudMemo ? sharedState[pid].memo : localMemo,
            });
            pendingSyncs.push({
              pid,
              dec: hasCloudDec ? undefined : (localDec || undefined),
              memo: hasCloudMemo ? undefined : (localMemo || undefined),
            });
          }
        });
        if (pendingSyncs.length > 0) {
          (async () => {
            for (const item of pendingSyncs) {
              await syncToCloud(item.pid, item.dec, item.memo);
            }
            showToast(`${pendingSyncs.length}件の判定をクラウドへ同期しました`);
          })();
        }
      }
      shortSection.items = projects.filter((p) => !isLongProject(p) && !isPosted(p));
      longSection.items = projects.filter((p) => isLongProject(p) && !isPosted(p));
      renderProjectList(shortSection);
      renderDetail(shortSection);
      renderProjectList(longSection);
      renderDetail(longSection);
      await loadSnsReport();
    } catch (err) {
      if (shortSection.countEl) shortSection.countEl.textContent = "0件";
      if (longSection.countEl) longSection.countEl.textContent = "0件";
      if (shortSection.detailEl) {
        shortSection.detailEl.innerHTML = "";
        const empty = createEl("div", "empty-state");
        empty.appendChild(
          createEl(
            "p",
            "",
            "作品一覧（data/projects.json）を読み込めませんでした。GitHub Pages またはローカルサーバー経由で開いてください。"
          )
        );
        shortSection.detailEl.appendChild(empty);
      }
    }
  }

  let activeMainMode = "short";
  let cachedSnsReport = null;

  function applyMainMode(mode, persist = true) {
    activeMainMode = mode === "long" ? "long" : "short";
    const shortSec = document.getElementById("short-video-section");
    const longSec = document.getElementById("long-video-section");
    const tabShort = document.getElementById("main-tab-short");
    const tabLong = document.getElementById("main-tab-long");
    if (shortSec) {
      shortSec.hidden = activeMainMode !== "short";
      shortSec.style.display = activeMainMode === "short" ? "" : "none";
    }
    if (longSec) {
      longSec.hidden = activeMainMode !== "long";
      longSec.style.display = activeMainMode === "long" ? "" : "none";
    }
    if (tabShort) {
      tabShort.classList.toggle("is-active", activeMainMode === "short");
      tabShort.setAttribute("aria-selected", activeMainMode === "short" ? "true" : "false");
    }
    if (tabLong) {
      tabLong.classList.toggle("is-active", activeMainMode === "long");
      tabLong.setAttribute("aria-selected", activeMainMode === "long" ? "true" : "false");
    }
    if (persist) {
      try {
        localStorage.setItem("risukoi-main-mode", activeMainMode);
      } catch (_) {}
      try {
        if (window.history && window.history.replaceState) {
          window.history.replaceState(null, "", `#${activeMainMode}`);
        }
      } catch (_) {}
    }
    if (cachedSnsReport) {
      renderSnsReport(cachedSnsReport, false);
    }
  }

  function setupMainModeTabs() {
    const tabShort = document.getElementById("main-tab-short");
    const tabLong = document.getElementById("main-tab-long");
    if (tabShort) tabShort.addEventListener("click", () => applyMainMode("short", true));
    if (tabLong) tabLong.addEventListener("click", () => applyMainMode("long", true));

    let initial = "short";
    const hash = (window.location.hash || "").replace("#", "").toLowerCase();
    if (hash === "long" || hash === "short") {
      initial = hash;
    } else {
      try {
        const saved = localStorage.getItem("risukoi-main-mode");
        if (saved === "long" || saved === "short") initial = saved;
      } catch (_) {}
    }
    applyMainMode(initial, false);
  }

  async function loadSnsReport(forceFresh = false) {
    const sec = document.getElementById("sns-trend-section");
    if (!sec) return;
    try {
      const url = `./data/sns_report.json?t=${Date.now()}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return;
      const rep = await res.json();
      cachedSnsReport = rep;
      renderSnsReport(rep, forceFresh);
    } catch (_) {
      // レポート未生成時は非表示のまま
    }
  }

  function formatElapsedHours(h) {
    const num = Number(h || 0);
    if (num < 24) return `${num.toFixed(1)}時間`;
    const days = Math.floor(num / 24);
    const rem = Math.round(num % 24);
    return rem > 0 ? `${days}日${rem}時間` : `${days}日`;
  }

  function buildLongGrowthChart(historyList) {
    const wrap = createEl("div", "growth-chart-wrap");
    const colors = ["#8c5a3c", "#1c7aa8", "#d63a6c", "#2e8555", "#c46210"];

    const legend = createEl("div", "growth-legend");
    historyList.forEach((item, idx) => {
      const li = createEl("span", "growth-legend-item");
      const dot = createEl("span", "growth-legend-dot");
      dot.style.background = colors[idx % colors.length];
      li.appendChild(dot);
      const shortTitle = (item.title || "").slice(0, 26) + ((item.title || "").length > 26 ? "…" : "");
      li.appendChild(document.createTextNode(shortTitle));
      legend.appendChild(li);
    });
    wrap.appendChild(legend);

    const allPts = historyList.flatMap((h) => h.points || []);
    const maxH = Math.max(24, ...allPts.map((p) => Number(p.hours_since_publish || 0)));
    const maxV = Math.max(10, ...allPts.map((p) => Number(p.views || 0)));

    const W = 680;
    const H = 230;
    const padL = 46;
    const padR = 20;
    const padT = 18;
    const padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const xOf = (h) => padL + (Math.min(h, maxH) / maxH) * plotW;
    const yOf = (v) => padT + plotH - (Math.min(v, maxV) / maxV) * plotH;

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.style.width = "100%";
    svg.style.minWidth = "440px";
    svg.style.height = "auto";
    svg.style.display = "block";

    // Y軸グリッド（4本）
    for (let i = 0; i <= 4; i++) {
      const val = Math.round((maxV * i) / 4);
      const y = yOf(val);
      const line = document.createElementNS(svgNS, "line");
      line.setAttribute("x1", String(padL));
      line.setAttribute("x2", String(W - padR));
      line.setAttribute("y1", String(y));
      line.setAttribute("y2", String(y));
      line.setAttribute("stroke", "#ece3d7");
      line.setAttribute("stroke-width", "1");
      svg.appendChild(line);

      const txt = document.createElementNS(svgNS, "text");
      txt.setAttribute("x", String(padL - 6));
      txt.setAttribute("y", String(y + 4));
      txt.setAttribute("text-anchor", "end");
      txt.setAttribute("font-size", "11");
      txt.setAttribute("fill", "#7a6858");
      txt.textContent = String(val);
      svg.appendChild(txt);
    }

    // X軸ラベル（公開後経過時間）
    for (let i = 0; i <= 4; i++) {
      const hVal = Math.round((maxH * i) / 4);
      const x = xOf(hVal);
      const txt = document.createElementNS(svgNS, "text");
      txt.setAttribute("x", String(x));
      txt.setAttribute("y", String(H - 10));
      txt.setAttribute("text-anchor", "middle");
      txt.setAttribute("font-size", "11");
      txt.setAttribute("fill", "#7a6858");
      txt.textContent = hVal >= 48 ? `${Math.round(hVal / 24)}日` : `${hVal}h`;
      svg.appendChild(txt);
    }

    // 各動画の折れ線＆点
    historyList.forEach((item, idx) => {
      const pts = item.points || [];
      if (pts.length === 0) return;
      const color = colors[idx % colors.length];
      const d = pts
        .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(Number(p.hours_since_publish || 0)).toFixed(1)},${yOf(Number(p.views || 0)).toFixed(1)}`)
        .join(" ");
      const path = document.createElementNS(svgNS, "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", color);
      path.setAttribute("stroke-width", "2.6");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      svg.appendChild(path);

      pts.forEach((p) => {
        const cx = xOf(Number(p.hours_since_publish || 0));
        const cy = yOf(Number(p.views || 0));
        const c = document.createElementNS(svgNS, "circle");
        c.setAttribute("cx", cx.toFixed(1));
        c.setAttribute("cy", cy.toFixed(1));
        c.setAttribute("r", "3.8");
        c.setAttribute("fill", color);
        c.setAttribute("stroke", "#fff");
        c.setAttribute("stroke-width", "1.5");
        const titleNode = document.createElementNS(svgNS, "title");
        titleNode.textContent = `${item.title}\n${p.ts}（公開後 ${formatElapsedHours(p.hours_since_publish)}）: ${p.views}回（+${p.delta_views ?? 0}）`;
        c.appendChild(titleNode);
        svg.appendChild(c);
      });
    });

    wrap.appendChild(svg);
    return wrap;
  }

  function renderSnsReport(rep, forceFresh = false) {
    const sec = document.getElementById("sns-trend-section");
    if (!sec || !rep) return;
    sec.innerHTML = "";

    const isLongMode = activeMainMode === "long";
    const panel = createEl("div", "panel trend-panel");
    const header = createEl("div", "panel-header trend-header");
    const titleEl = createEl(
      "h2",
      "",
      isLongMode
        ? "📖 長尺動画（16:9）分析 ＆ 時間経過伸び率レポート"
        : "📊 ショート・リール SNS分析レポート"
    );
    titleEl.id = "trend-heading";
    header.appendChild(titleEl);

    const headerActions = createEl("div", "");
    headerActions.style.display = "flex";
    headerActions.style.alignItems = "center";
    headerActions.style.gap = "8px";
    headerActions.style.flexWrap = "wrap";

    headerActions.appendChild(createEl("span", "count-pill", `更新: ${rep.updated_at || "-"}`));

    const refreshBtn = createEl(
      "button",
      "filter-pill",
      forceFresh ? "✅ 最新データ取得済み" : "🔄 最新データに更新"
    );
    refreshBtn.type = "button";
    refreshBtn.style.cursor = "pointer";
    refreshBtn.addEventListener("click", async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = "⏳ 更新中…";
      await loadSnsReport(true);
    });
    headerActions.appendChild(refreshBtn);

    const triggerLink = createEl("a", "filter-pill", "⚡ 今すぐ再集計");
    triggerLink.href = "https://github.com/resonancechiropractic-a11y/movie-project/actions/workflows/daily_publish.yml";
    triggerLink.target = "_blank";
    triggerLink.rel = "noopener noreferrer";
    triggerLink.title = "GitHub Actions で YouTube / Instagram の最新データを今すぐ再集計します";
    triggerLink.style.textDecoration = "none";
    headerActions.appendChild(triggerLink);

    header.appendChild(headerActions);
    panel.appendChild(header);

    const cs = rep.channel_stats || {};
    const statsSummary = [];
    if (cs.youtube_videos !== undefined) {
      statsSummary.push(`YouTube 登録者 ${cs.youtube_subscribers ?? 0}人 / 総再生 ${cs.youtube_views ?? 0}回 / 動画 ${cs.youtube_videos}本`);
    }
    if (!isLongMode && cs.ig_media !== undefined) {
      statsSummary.push(`Instagram フォロワー ${cs.ig_followers ?? 0}人 / 投稿 ${cs.ig_media}件`);
    }
    if (statsSummary.length > 0) {
      panel.appendChild(createEl("p", "project-item-sub", statsSummary.join("　｜　")));
    }

    const buildVideoTable = (list, includeDuration) => {
      const tblWrap = createEl("div", "trend-table-wrap");
      const tbl = createEl("table", "trend-table");
      const thead = createEl("thead");
      const hr = createEl("tr");
      const headers = includeDuration
        ? ["公開", "タイトル", "尺", "経過", "再生", "伸び率(回/時)", "いいね", "コメント"]
        : ["公開", "媒体", "タイトル", "再生", "いいね", "保存", "シェア", "コメント"];
      headers.forEach((h) => hr.appendChild(createEl("th", "", h)));
      thead.appendChild(hr);
      tbl.appendChild(thead);
      const tbody = createEl("tbody");
      list.forEach((v) => {
        const tr = createEl("tr");
        tr.appendChild(createEl("td", "", v.published_at || "-"));
        if (!includeDuration) {
          tr.appendChild(createEl("td", "", v.platform || ""));
        }
        const titleTd = createEl("td");
        if (v.url) {
          const a = createEl("a", "trend-link", v.title || "");
          a.href = v.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          titleTd.appendChild(a);
        } else {
          titleTd.textContent = v.title || "";
        }
        tr.appendChild(titleTd);
        const nums = includeDuration
          ? [
              v.duration || "-",
              v.hours_since_publish !== undefined ? formatElapsedHours(v.hours_since_publish) : "-",
              v.views,
              v.views_per_hour !== undefined ? `${v.views_per_hour}` : "-",
              v.likes,
              v.comments,
            ]
          : [v.views, v.likes, v.saves, v.shares, v.comments];
        nums.forEach((n) => {
          tr.appendChild(createEl("td", "num", String(n ?? 0)));
        });
        tbody.appendChild(tr);
      });
      tbl.appendChild(tbody);
      tblWrap.appendChild(tbl);
      return tblWrap;
    };

    if (isLongMode) {
      // ===== 長尺専用レポート =====
      const longVideos = Array.isArray(rep.long_videos) ? rep.long_videos : [];
      if (longVideos.length > 0) {
        panel.appendChild(createEl("h3", "", `📖 公開中の長尺動画（${longVideos.length}本）`));
        panel.appendChild(buildVideoTable(longVideos, true));

        // 時間経過ごとの伸び率サマリーカード＆推移グラフ
        const histMap = rep.long_video_history || {};
        const historyList = longVideos
          .map((lv) => {
            const vid = lv.video_id || (lv.url || "").split("v=").pop();
            return histMap[vid] || {
              video_id: vid,
              title: lv.title,
              url: lv.url,
              published_at: lv.published_at,
              points: [
                { ts: lv.published_at || "-", hours_since_publish: 0, views: 0, delta_views: 0, interval_vph: 0 },
                {
                  ts: rep.updated_at || "-",
                  hours_since_publish: lv.hours_since_publish || 1,
                  views: lv.views || 0,
                  delta_views: lv.views || 0,
                  interval_vph: lv.views_per_hour || 0,
                },
              ],
            };
          });

        panel.appendChild(createEl("h3", "", "📈 時間経過ごとの伸び率（公開後経過時間 × 再生数）"));

        const cardGrid = createEl("div", "growth-card-grid");
        longVideos.forEach((lv) => {
          const card = createEl("div", "growth-card");
          card.appendChild(createEl("p", "growth-card-title", lv.title || ""));
          const kpi = createEl("div", "growth-kpi-row");
          kpi.innerHTML =
            `<span>現在 <strong class="growth-kpi-val">${lv.views ?? 0}</strong>回</span>` +
            `<span>経過 <strong>${formatElapsedHours(lv.hours_since_publish)}</strong></span>` +
            `<span>平均ペース <strong class="growth-kpi-val">${lv.views_per_hour ?? 0}</strong>回/時</span>` +
            `<span>直近増分 <strong>+${lv.recent_delta_views ?? 0}回</strong></span>`;
          card.appendChild(kpi);
          cardGrid.appendChild(card);
        });
        panel.appendChild(cardGrid);

        panel.appendChild(buildLongGrowthChart(historyList));

        // 詳細な時間経過スナップショット履歴（折りたたみ）
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.className = "filter-pill";
        summary.style.cursor = "pointer";
        summary.style.display = "inline-block";
        summary.textContent = "🕒 時間経過の計測ログを見る（毎日11:45・20:15に自動蓄積）";
        details.appendChild(summary);

        historyList.forEach((h) => {
          const subTitle = createEl("p", "project-item-sub", `🎬 ${h.title}`);
          subTitle.style.marginTop = "10px";
          subTitle.style.fontWeight = "700";
          details.appendChild(subTitle);
          const wrap = createEl("div", "trend-table-wrap");
          const tbl = createEl("table", "trend-table");
          const thead = createEl("thead");
          const hr = createEl("tr");
          ["計測日時", "公開後経過", "再生数", "前回比増分", "区間ペース(回/時)"].forEach((c) => hr.appendChild(createEl("th", "", c)));
          thead.appendChild(hr);
          tbl.appendChild(thead);
          const tbody = createEl("tbody");
          (h.points || []).slice().reverse().forEach((pt) => {
            const tr = createEl("tr");
            tr.appendChild(createEl("td", "", pt.ts || "-"));
            tr.appendChild(createEl("td", "num", formatElapsedHours(pt.hours_since_publish)));
            tr.appendChild(createEl("td", "num", String(pt.views ?? 0)));
            tr.appendChild(createEl("td", "num", `+${pt.delta_views ?? 0}`));
            tr.appendChild(createEl("td", "num", String(pt.interval_vph ?? 0)));
            tbody.appendChild(tr);
          });
          tbl.appendChild(tbody);
          wrap.appendChild(tbl);
          details.appendChild(wrap);
        });
        panel.appendChild(details);
      } else {
        panel.appendChild(createEl("p", "project-item-sub", "公開済みの長尺動画データはまだありません。"));
      }
    } else {
      // ===== ショート・リール専用レポート =====
      const videos = Array.isArray(rep.videos) ? rep.videos : [];
      const shortVideos = videos.filter((v) => !v.is_long);
      if (shortVideos.length > 0) {
        const topShorts = shortVideos.slice(0, 5);
        const restShorts = shortVideos.slice(5);
        panel.appendChild(createEl("h3", "", `📱 ショート・リール ベスト5（全${shortVideos.length}件）`));
        panel.appendChild(buildVideoTable(topShorts, false));
        if (restShorts.length > 0) {
          const details = document.createElement("details");
          details.style.marginTop = "8px";
          const summary = document.createElement("summary");
          summary.className = "filter-pill";
          summary.style.cursor = "pointer";
          summary.style.display = "inline-block";
          summary.textContent = `📂 6位以降を表示（残り${restShorts.length}件）`;
          details.appendChild(summary);
          details.appendChild(buildVideoTable(restShorts, false));
          panel.appendChild(details);
        }
      }

      // Instagram インサイト分析（ジャンル別平均反応）
      const igSum = rep.ig_insights_summary || {};
      const genreBreakdown = igSum.genre_breakdown || {};
      const genreEntries = Object.entries(genreBreakdown);
      if (genreEntries.length > 0) {
        const hasPerm = Boolean(igSum.has_insights_permission);
        panel.appendChild(
          createEl(
            "h3",
            "",
            `📸 Instagram ジャンル別分析（${hasPerm ? "詳細インサイト連携中" : "いいね・コメント集計中"}）`
          )
        );
        const gWrap = createEl("div", "trend-table-wrap");
        const gTbl = createEl("table", "trend-table");
        const gHead = createEl("thead");
        const gHr = createEl("tr");
        const gCols = hasPerm
          ? ["ジャンル", "投稿数", "平均再生", "平均いいね", "保存", "シェア", "コメント"]
          : ["ジャンル", "投稿数", "平均いいね", "合計いいね", "コメント"];
        gCols.forEach((h) => gHr.appendChild(createEl("th", "", h)));
        gHead.appendChild(gHr);
        gTbl.appendChild(gHead);
        const gBody = createEl("tbody");
        genreEntries
          .sort((a, b) => (b[1].avg_views || b[1].avg_likes || 0) - (a[1].avg_views || a[1].avg_likes || 0))
          .forEach(([gName, gs]) => {
            const tr = createEl("tr");
            const label = gName === igSum.best_genre ? `🏆 ${gName}` : gName;
            tr.appendChild(createEl("td", "", label));
            const vals = hasPerm
              ? [gs.count, gs.avg_views ?? 0, gs.avg_likes ?? 0, gs.saves ?? 0, gs.shares ?? 0, gs.comments ?? 0]
              : [gs.count, gs.avg_likes ?? 0, gs.likes ?? 0, gs.comments ?? 0];
            vals.forEach((n) => tr.appendChild(createEl("td", "num", String(n))));
            gBody.appendChild(tr);
          });
        gTbl.appendChild(gBody);
        gWrap.appendChild(gTbl);
        panel.appendChild(gWrap);
      }

      // 傾向分析 ＆ 次回おすすめ企画（自動設計された次回台本は削除）
      const grid = createEl("div", "trend-grid");
      const analysisCard = createEl("div", "trend-card");
      analysisCard.appendChild(createEl("h3", "", "🔍 上位動画の勝ちパターン分析"));
      const cleanAnalysis = (rep.analysis_markdown || "").replace(/^##.*\n+/, "").trim();
      analysisCard.appendChild(createEl("p", "trend-body-text", cleanAnalysis));
      grid.appendChild(analysisCard);

      const ideasCard = createEl("div", "trend-card");
      ideasCard.appendChild(createEl("h3", "", "💡 次回おすすめ企画トップ3"));
      const ol = createEl("ol", "trend-ideas-list");
      (rep.next_ideas || []).forEach((idea) => {
        ol.appendChild(createEl("li", "", idea));
      });
      ideasCard.appendChild(ol);
      grid.appendChild(ideasCard);
      panel.appendChild(grid);
    }

    sec.appendChild(panel);
    sec.hidden = false;
  }

  setupMainModeTabs();
  init();
})();
