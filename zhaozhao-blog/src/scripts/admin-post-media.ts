import {
  type ArticleImageCompressionResult,
  compressArticleImage,
} from "../lib/admin/article-image-compression";
import { formatAdminError, readAdminJsonResponse } from "../lib/admin/http-client";
import {
  extractAssetBasename,
  findRelativeImagesInMarkdown,
  matchFilesToRelativeImages,
  replaceRelativeMarkdownImages,
} from "../lib/admin/post-authoring";
import { postUploadCoordinator } from "../lib/admin/post-editor-state";

type PostContext = { postId?: string; draftToken: string };
type MediaAsset = {
  id: string;
  key: string;
  url: string;
  originalName: string;
  contentType: string;
  sizeBytes?: number;
  usages: Array<"library" | "cover" | "inline">;
  sharedBy: number;
};
type PostContextDetail = PostContext & { assets?: MediaAsset[] };

const page = document.querySelector<HTMLElement>("[data-post-page]");

if (page) {
  const form = page.querySelector<HTMLFormElement>("[data-record-form]")!;
  const coverInput = form.elements.namedItem("cover") as HTMLInputElement;
  const coverAltInput = form.elements.namedItem("coverAlt") as HTMLInputElement;
  const coverAssetInput = form.elements.namedItem("coverAssetId") as HTMLInputElement;
  const retainedAssetsInput = form.elements.namedItem("retainedAssetIds") as HTMLInputElement;
  const bodyInput = form.elements.namedItem("body") as HTMLTextAreaElement;
  const coverFileInput = page.querySelector<HTMLInputElement>("[data-post-cover-upload]")!;
  const inlineFileInput = page.querySelector<HTMLInputElement>("[data-post-inline-upload]")!;
  const localImagesBanner = page.querySelector<HTMLElement>("[data-post-local-images]");
  const localImagesList = page.querySelector<HTMLElement>("[data-post-local-images-list]");
  const localImagesInput = page.querySelector<HTMLInputElement>("[data-post-local-images-upload]");
  const localImagesBrowse = page.querySelector<HTMLElement>("[data-post-local-images-browse]");
  const dropzone = page.querySelector<HTMLElement>("[data-post-cover-dropzone]")!;
  const coverImage = page.querySelector<HTMLImageElement>("[data-post-cover-image]")!;
  const coverEmpty = page.querySelector<HTMLElement>("[data-post-cover-empty]")!;
  const mediaList = page.querySelector<HTMLElement>("[data-post-media-list]")!;
  const mediaEmpty = page.querySelector<HTMLElement>("[data-post-media-empty]")!;
  const mediaStatuses = [...page.querySelectorAll<HTMLElement>("[data-post-media-status]")];
  const coverBrowseButton = page.querySelector<HTMLElement>("[data-post-cover-browse]")!;
  const inlineBrowseButton = page.querySelector<HTMLElement>("[data-post-inline-browse]")!;
  const coverRemoveButton = page.querySelector<HTMLButtonElement>("[data-post-cover-remove]")!;
  const assets = new Map<string, MediaAsset>();
  let pendingRelativeImages: string[] = [];
  let context: PostContext = { draftToken: "" };
  let contextVersion = 0;
  let backfillStarted = false;

  const setMediaStatus = (message: string, error = false, progress = false) => {
    for (const mediaStatus of mediaStatuses) {
      mediaStatus.textContent = message;
      mediaStatus.toggleAttribute("data-error", error);
      mediaStatus.toggleAttribute("data-progress", Boolean(message) && !error && progress);
    }
  };

  const updateUploadActionState = () => {
    const locked =
      postUploadCoordinator.isPending() || page.hasAttribute("data-post-action-locked");
    coverBrowseButton.setAttribute("aria-disabled", String(locked));
    inlineBrowseButton.setAttribute("aria-disabled", String(locked));
    localImagesBrowse?.setAttribute("aria-disabled", String(locked));
    coverRemoveButton.disabled = locked;
    coverFileInput.disabled = locked;
    inlineFileInput.disabled = locked;
    if (localImagesInput) localImagesInput.disabled = locked;
    dropzone.setAttribute("aria-disabled", String(locked));
    for (const button of page.querySelectorAll<HTMLButtonElement>("[data-post-media-action]")) {
      const isCurrentCover = button.matches("[data-post-set-cover][data-current-cover]");
      button.disabled = locked || isCurrentCover;
    }
  };

  postUploadCoordinator.subscribe(updateUploadActionState);

  const usageLabel = (usage: MediaAsset["usages"][number]) =>
    ({
      cover: "封面",
      inline: "正文",
      library: "图库",
    })[usage];

  const formatSize = (size?: number) => {
    if (size === undefined) return "大小未知";
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KiB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
  };

  const compressionSummary = ({
    file,
    originalBytes,
    compressed,
    animationPreserved,
  }: ArticleImageCompressionResult) => {
    if (animationPreserved) return "，动画已保留原格式";
    if (!compressed) return "，原文件已是较小版本";
    const savedPercent = Math.max(1, Math.round((1 - file.size / originalBytes) * 100));
    return `，无损压缩 ${formatSize(originalBytes)} → ${formatSize(file.size)}，减少 ${savedPercent}%`;
  };

  const readableAssetName = (asset: MediaAsset) =>
    asset.originalName.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");

  const syncRetainedAssets = () => {
    retainedAssetsInput.value = JSON.stringify([...assets.keys()]);
  };

  const renderLocalImagesBanner = () => {
    if (!localImagesBanner || !localImagesList) return;
    if (pendingRelativeImages.length === 0) {
      localImagesBanner.hidden = true;
      localImagesList.textContent = "";
      return;
    }
    const previewNames = pendingRelativeImages.slice(0, 6).map(extractAssetBasename);
    const extra =
      pendingRelativeImages.length > previewNames.length
        ? ` 等共 ${pendingRelativeImages.length} 张`
        : `（共 ${pendingRelativeImages.length} 张）`;
    localImagesList.textContent = `待上传替换：${previewNames.join("、")}${extra}`;
    localImagesBanner.hidden = false;
  };

  const syncPendingRelativeImagesFromBody = () => {
    pendingRelativeImages = findRelativeImagesInMarkdown(bodyInput.value);
    renderLocalImagesBanner();
  };

  const renderCover = () => {
    const url = coverInput.value.trim();
    if (url) {
      coverImage.src = url;
      coverImage.alt = coverAltInput.value.trim() || "当前文章封面预览";
      coverImage.hidden = false;
      coverEmpty.hidden = true;
    } else {
      coverImage.removeAttribute("src");
      coverImage.alt = "";
      coverImage.hidden = true;
      coverEmpty.hidden = false;
    }
  };

  const emitChanged = () => {
    document.dispatchEvent(
      new CustomEvent("admin:post-media-changed", {
        detail: { ...context, assets: [...assets.values()] },
      }),
    );
  };

  const addUsage = (asset: MediaAsset, usage: MediaAsset["usages"][number]) => {
    if (!asset.usages.includes(usage)) asset.usages = [...asset.usages, usage];
  };

  const removeUsage = (asset: MediaAsset, usage: MediaAsset["usages"][number]) => {
    asset.usages = asset.usages.filter((value) => value !== usage);
  };

  const setCover = (asset: MediaAsset) => {
    for (const current of assets.values()) removeUsage(current, "cover");
    addUsage(asset, "library");
    addUsage(asset, "cover");
    assets.set(asset.id, asset);
    coverAssetInput.value = asset.id;
    coverInput.value = asset.url;
    if (!coverAltInput.value.trim()) {
      coverAltInput.value = readableAssetName(asset);
    }
    syncRetainedAssets();
    renderCover();
    renderGallery();
    emitChanged();
  };

  const clearCover = () => {
    const current = assets.get(coverAssetInput.value);
    if (current) removeUsage(current, "cover");
    coverAssetInput.value = "";
    coverInput.value = "";
    coverAltInput.value = "";
    renderCover();
    renderGallery();
    emitChanged();
  };

  const removeAsset = async (asset: MediaAsset) => {
    const removalVersion = contextVersion;
    setMediaStatus(`正在从本文移除 ${asset.originalName}…`, false, true);
    try {
      if (context.postId) {
        const response = await fetch(`/api/admin/posts/${context.postId}/assets/${asset.id}/`, {
          method: "DELETE",
        });
        const result = await readAdminJsonResponse(response, "图片移除失败");
        if (!response.ok) throw new Error(formatAdminError(result, "图片移除失败。"));
      }
      if (removalVersion !== contextVersion || !postUploadCoordinator.isCurrent(removalVersion))
        return;
      assets.delete(asset.id);
      if (coverAssetInput.value === asset.id) {
        coverAssetInput.value = "";
        coverInput.value = "";
        coverAltInput.value = "";
        renderCover();
      }
      syncRetainedAssets();
      renderGallery();
      setMediaStatus("");
      emitChanged();
    } catch (error) {
      if (removalVersion === contextVersion) {
        setMediaStatus(error instanceof Error ? error.message : "图片移除失败。", true);
      }
    }
  };

  const insertMarkdown = (asset: MediaAsset) => {
    const start = bodyInput.selectionStart ?? bodyInput.value.length;
    const end = bodyInput.selectionEnd ?? start;
    const alt = readableAssetName(asset).replace(/([\\[\]])/g, "\\$1");
    const before = bodyInput.value.slice(0, start);
    const after = bodyInput.value.slice(end);
    const prefix = before && !before.endsWith("\n") ? "\n" : "";
    const suffix = after && !after.startsWith("\n") ? "\n" : "";
    const markdown = `${prefix}![${alt}](${asset.url})${suffix}`;
    bodyInput.setRangeText(markdown, start, end, "end");
    bodyInput.dispatchEvent(new Event("input", { bubbles: true }));
    addUsage(asset, "library");
    addUsage(asset, "inline");
    assets.set(asset.id, asset);
    syncRetainedAssets();
    renderGallery();
    bodyInput.focus();
    emitChanged();
  };

  function renderGallery() {
    mediaList.replaceChildren();
    mediaEmpty.hidden = assets.size > 0;
    for (const asset of assets.values()) {
      const card = document.createElement("article");
      card.className = "admin-post-media-card";

      const image = document.createElement("img");
      image.src = asset.url;
      image.alt = "";
      image.loading = "lazy";
      card.append(image);

      const body = document.createElement("div");
      body.className = "admin-post-media-card__body";
      const name = document.createElement("strong");
      name.textContent = asset.originalName;
      name.title = asset.originalName;
      const meta = document.createElement("span");
      meta.textContent = formatSize(asset.sizeBytes);
      body.append(name, meta);

      const badges = document.createElement("div");
      badges.className = "admin-post-media-card__badges";
      for (const usage of asset.usages) {
        const badge = document.createElement("span");
        badge.textContent = usageLabel(usage);
        badges.append(badge);
      }
      if (asset.sharedBy > 0) {
        const shared = document.createElement("span");
        shared.className = "admin-post-media-card__shared";
        shared.textContent = `被其他 ${asset.sharedBy} 篇文章使用`;
        badges.append(shared);
      }
      body.append(badges);

      const actions = document.createElement("div");
      actions.className = "admin-post-media-card__actions";

      const insertButton = document.createElement("button");
      insertButton.type = "button";
      insertButton.className = "admin-button admin-button--small";
      insertButton.dataset.postMediaAction = "";
      insertButton.dataset.postInsertInline = "";
      insertButton.textContent = "插入正文";
      insertButton.disabled =
        postUploadCoordinator.isPending() || page!.hasAttribute("data-post-action-locked");
      insertButton.addEventListener("click", () => {
        insertMarkdown(asset);
        setMediaStatus(`已将 ${asset.originalName} 插入正文光标位置。`);
      });

      const coverButton = document.createElement("button");
      coverButton.type = "button";
      coverButton.className = "admin-button admin-button--small";
      coverButton.dataset.postMediaAction = "";
      coverButton.dataset.postSetCover = "";
      coverButton.textContent = coverAssetInput.value === asset.id ? "当前封面" : "设为封面";
      coverButton.toggleAttribute("data-current-cover", coverAssetInput.value === asset.id);
      coverButton.disabled =
        coverAssetInput.value === asset.id ||
        postUploadCoordinator.isPending() ||
        page!.hasAttribute("data-post-action-locked");
      coverButton.addEventListener("click", () => setCover(asset));

      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "admin-button admin-button--small admin-button--danger";
      removeButton.dataset.postMediaAction = "";
      removeButton.textContent = "从本文移除";
      removeButton.disabled =
        postUploadCoordinator.isPending() || page!.hasAttribute("data-post-action-locked");
      removeButton.addEventListener("click", () => void removeAsset(asset));

      actions.append(insertButton, coverButton, removeButton);
      body.append(actions);
      card.append(body);
      mediaList.append(card);
    }
  }

  const uploadFile = async (file: File) => {
    const uploadContext = { ...context };
    const uploadVersion = contextVersion;
    if (!uploadContext.postId && !uploadContext.draftToken)
      throw new Error("草稿标识尚未准备好，请重试。");
    const compression = await compressArticleImage(file);
    const body = new FormData();
    body.append("file", compression.file);
    body.append(
      uploadContext.postId ? "postId" : "draftToken",
      uploadContext.postId ?? uploadContext.draftToken,
    );
    const response = await fetch("/api/admin/post-assets/", { method: "POST", body });
    const result = await readAdminJsonResponse<{ asset: MediaAsset }>(
      response,
      `${file.name} 上传失败`,
    );
    if (!response.ok) throw new Error(formatAdminError(result, `${file.name} 上传失败。`));
    const asset = result.data?.asset;
    if (!asset) throw new Error(`${file.name} 上传结果不完整。`);
    if (uploadVersion !== contextVersion || !postUploadCoordinator.isCurrent(uploadVersion)) {
      throw new Error("文章已切换，刚上传的图片不会附加到当前文章。");
    }
    addUsage(asset, "library");
    assets.set(asset.id, asset);
    syncRetainedAssets();
    renderGallery();
    emitChanged();
    return { asset, compression };
  };

  const uploadCover = async (file?: File) => {
    if (!file) return;
    const localPreviewUrl = URL.createObjectURL(file);
    coverImage.src = localPreviewUrl;
    coverImage.alt = coverAltInput.value.trim() || file.name.replace(/\.[^.]+$/, "");
    coverImage.hidden = false;
    coverEmpty.hidden = true;
    setMediaStatus(`正在无损压缩并上传封面 ${file.name}…`, false, true);
    try {
      const uploaded = await uploadFile(file);
      setCover(uploaded.asset);
      setMediaStatus(`封面已上传${compressionSummary(uploaded.compression)}，保存文章后生效。`);
    } catch (error) {
      renderCover();
      setMediaStatus(error instanceof Error ? error.message : "封面上传失败。", true);
      throw error;
    } finally {
      URL.revokeObjectURL(localPreviewUrl);
      coverFileInput.value = "";
    }
  };

  const uploadInline = async (files: File[]) => {
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length === 0) return;
    try {
      for (const [index, file] of imageFiles.entries()) {
        setMediaStatus(
          `正在无损压缩并上传第 ${index + 1} / ${imageFiles.length} 张：${file.name}`,
          false,
          true,
        );
        const uploaded = await uploadFile(file);
        insertMarkdown(uploaded.asset);
        setMediaStatus(
          `第 ${index + 1} / ${imageFiles.length} 张已上传${compressionSummary(uploaded.compression)}`,
        );
      }
      setMediaStatus(`已压缩并插入 ${imageFiles.length} 张图片，保存文章后生效。`);
    } catch (error) {
      setMediaStatus(error instanceof Error ? error.message : "正文图片上传失败。", true);
      throw error;
    } finally {
      inlineFileInput.value = "";
    }
  };

  const uploadAndReplaceLocalImages = async (files: File[]) => {
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length === 0) return;
    const currentPending =
      pendingRelativeImages.length > 0
        ? pendingRelativeImages
        : findRelativeImagesInMarkdown(bodyInput.value);
    if (currentPending.length === 0) {
      await uploadInline(imageFiles);
      return;
    }
    const { matched, unmatchedPaths } = matchFilesToRelativeImages(currentPending, imageFiles);
    if (matched.length === 0) {
      setMediaStatus(
        `所选文件与待替换路径不匹配（需要：${currentPending.map(extractAssetBasename).join("、")}）。`,
        true,
      );
      if (localImagesInput) localImagesInput.value = "";
      return;
    }
    try {
      const replacements = new Map<string, string>();
      for (const [index, entry] of matched.entries()) {
        const file = imageFiles[entry.fileIndex];
        setMediaStatus(
          `正在匹配替换第 ${index + 1} / ${matched.length} 张本地图片：${file.name}`,
          false,
          true,
        );
        const uploaded = await uploadFile(file);
        addUsage(uploaded.asset, "inline");
        for (const path of entry.paths) {
          replacements.set(path, uploaded.asset.url);
        }
      }
      const replaced = replaceRelativeMarkdownImages(bodyInput.value, replacements);
      bodyInput.value = replaced.body;
      bodyInput.dispatchEvent(new Event("input", { bubbles: true }));
      pendingRelativeImages = replaced.remaining;
      renderLocalImagesBanner();
      renderGallery();
      syncRetainedAssets();
      emitChanged();

      if (replaced.remaining.length === 0) {
        setMediaStatus(`已自动上传并替换 ${replaced.replacedCount} 处本地图片路径，无需手动修改。`);
      } else {
        setMediaStatus(
          `已替换 ${replaced.replacedCount} 处路径，还剩 ${unmatchedPaths.length} 个本地图片待选择。`,
        );
      }
    } catch (error) {
      setMediaStatus(error instanceof Error ? error.message : "本地图片替换失败。", true);
      throw error;
    } finally {
      if (localImagesInput) localImagesInput.value = "";
    }
  };

  const replaceAssets = (nextAssets: MediaAsset[]) => {
    assets.clear();
    for (const asset of nextAssets) assets.set(asset.id, asset);
    const cover = nextAssets.find(({ usages }) => usages.includes("cover"));
    coverAssetInput.value = cover?.id ?? "";
    if (cover) coverInput.value = cover.url;
    syncRetainedAssets();
    renderCover();
    renderGallery();
  };

  const refreshAssets = async (postId: string) => {
    const refreshVersion = contextVersion;
    const response = await fetch(`/api/admin/posts/${postId}/assets/`);
    const result = await readAdminJsonResponse<MediaAsset[]>(response, "文章图库读取失败");
    if (!response.ok) throw new Error(formatAdminError(result, "文章图库读取失败。"));
    if (context.postId !== postId || refreshVersion !== contextVersion) return;
    replaceAssets(result.data ?? []);
  };

  const runBackfill = async () => {
    if (backfillStarted) return;
    backfillStarted = true;
    try {
      const response = await fetch("/api/admin/post-assets/backfill/", { method: "POST" });
      const result = await readAdminJsonResponse<{ registered: number; linked: number }>(
        response,
        "旧图片登记失败",
      );
      if (!response.ok) throw new Error(formatAdminError(result, "旧图片登记失败。"));
      if (
        context.postId &&
        ((result.data?.registered ?? 0) > 0 || (result.data?.linked ?? 0) > 0)
      ) {
        await refreshAssets(context.postId);
      }
    } catch (error) {
      setMediaStatus(error instanceof Error ? error.message : "旧图片登记失败。", true);
    }
  };

  document.addEventListener("admin:post-context", (event) => {
    const detail = (event as CustomEvent<PostContextDetail>).detail;
    contextVersion = postUploadCoordinator.currentVersion();
    context = {
      ...(detail.postId ? { postId: detail.postId } : {}),
      draftToken: detail.draftToken,
    };
    setMediaStatus("");
    if (detail.assets) {
      replaceAssets(detail.assets);
    } else if (detail.postId) {
      void refreshAssets(detail.postId).catch((error: unknown) => {
        setMediaStatus(error instanceof Error ? error.message : "文章图库读取失败。", true);
      });
    } else {
      replaceAssets([]);
    }
    syncPendingRelativeImagesFromBody();
  });

  document.addEventListener("admin:post-relative-images", (event) => {
    const detail = (event as CustomEvent<{ relativeImages?: string[] }>).detail;
    const incoming = Array.isArray(detail?.relativeImages) ? detail.relativeImages : [];
    const merged = [...new Set([...incoming, ...findRelativeImagesInMarkdown(bodyInput.value)])];
    pendingRelativeImages = merged;
    renderLocalImagesBanner();
  });

  const trackUpload = (operation: () => Promise<void>) => {
    const version = contextVersion;
    postUploadCoordinator.beginAttempt(version);
    void postUploadCoordinator.track(operation(), version).catch(() => undefined);
  };

  const isLocked = () =>
    postUploadCoordinator.isPending() || page.hasAttribute("data-post-action-locked");

  coverRemoveButton.addEventListener("click", clearCover);
  coverFileInput.addEventListener("change", () => {
    const file = coverFileInput.files?.[0];
    if (file) trackUpload(() => uploadCover(file));
  });
  inlineFileInput.addEventListener("change", () => {
    const files = [...(inlineFileInput.files ?? [])];
    if (files.length > 0) trackUpload(() => uploadInline(files));
  });
  localImagesInput?.addEventListener("change", () => {
    const files = [...(localImagesInput.files ?? [])];
    if (files.length > 0) trackUpload(() => uploadAndReplaceLocalImages(files));
  });
  coverAltInput.addEventListener("input", renderCover);
  bodyInput.addEventListener("input", syncPendingRelativeImagesFromBody);

  bodyInput.addEventListener("paste", (event) => {
    const items = [...(event.clipboardData?.items ?? [])];
    const files: File[] = [];
    for (const [index, item] of items.entries()) {
      if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
      const raw = item.getAsFile();
      if (!raw) continue;
      if (raw.name) {
        files.push(raw);
      } else {
        const ext = raw.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
        files.push(new File([raw], `paste-${Date.now()}-${index + 1}.${ext}`, { type: raw.type }));
      }
    }
    if (files.length === 0) return;
    event.preventDefault();
    if (isLocked()) {
      setMediaStatus("请等待当前图片上传完成。", true);
      return;
    }
    trackUpload(() => uploadInline(files));
  });

  for (const eventName of ["dragenter", "dragover"]) {
    bodyInput.addEventListener(eventName, (event) => {
      const dragEvent = event as DragEvent;
      if (!dragEvent.dataTransfer?.types.includes("Files")) return;
      dragEvent.preventDefault();
      bodyInput.setAttribute("data-dragging", "");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    bodyInput.addEventListener(eventName, (event) => {
      event.preventDefault();
      bodyInput.removeAttribute("data-dragging");
    });
  }
  bodyInput.addEventListener("drop", (event) => {
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length === 0) return;
    const markdownFile = files.find((file) => /\.(md|markdown)$/i.test(file.name));
    if (markdownFile) {
      event.stopPropagation();
      if (!isLocked()) {
        document.dispatchEvent(
          new CustomEvent("admin:post-import-file", { detail: { file: markdownFile } }),
        );
      }
      return;
    }
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length > 0 && !isLocked()) {
      event.stopPropagation();
      trackUpload(() => uploadInline(imageFiles));
    }
  });

  if (localImagesBanner) {
    for (const eventName of ["dragenter", "dragover"]) {
      localImagesBanner.addEventListener(eventName, (event) => {
        event.preventDefault();
        localImagesBanner.setAttribute("data-dragging", "");
      });
    }
    for (const eventName of ["dragleave", "drop"]) {
      localImagesBanner.addEventListener(eventName, (event) => {
        event.preventDefault();
        localImagesBanner.removeAttribute("data-dragging");
      });
    }
    localImagesBanner.addEventListener("drop", (event) => {
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0 && !isLocked()) {
        trackUpload(() => uploadAndReplaceLocalImages(files));
      }
    });
  }

  for (const eventName of ["dragenter", "dragover"]) {
    dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropzone.setAttribute("data-dragging", "");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropzone.removeAttribute("data-dragging");
    });
  }
  dropzone.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files[0];
    if (file && !isLocked()) {
      trackUpload(() => uploadCover(file));
    }
  });

  renderCover();
  renderGallery();
  renderLocalImagesBanner();
  updateUploadActionState();
  void runBackfill();
}
