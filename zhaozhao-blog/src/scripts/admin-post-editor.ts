import { formatAdminError, readAdminJsonResponse } from "../lib/admin/http-client";
import {
  countMarkdownWords,
  extractPlainTextSummary,
  renderSafeMarkdownPreview,
  resolvePostSubmitDefaults,
} from "../lib/admin/post-authoring";
import {
  buildPostMediaPayload,
  type ClientPostContext,
  ContextActionQueue,
  LatestTargetRequest,
  nextSlugValue,
  postContextKey,
  postUploadCoordinator,
  preparePostContextChange,
  type TargetRequest,
} from "../lib/admin/post-editor-state";

type PostContext = ClientPostContext;
type PostAsset = {
  id: string;
  url: string;
  usages: Array<"library" | "cover" | "inline">;
};
type PostRecord = Record<string, unknown> & {
  id?: string;
  title?: string;
};
type MarkdownFormatAction = "h2" | "bold" | "italic" | "quote" | "code" | "codeblock" | "link";

const page = document.querySelector<HTMLElement>("[data-post-page]");

if (page) {
  const composePanel = page.querySelector<HTMLElement>("[data-post-compose]");
  const form = page.querySelector<HTMLFormElement>("[data-record-form]")!;
  const status = page.querySelector<HTMLElement>("[data-record-status]")!;
  const editorTitle = page.querySelector<HTMLElement>("[data-editor-title]");
  const contextLabel = page.querySelector<HTMLElement>("[data-post-context-label]");
  const slugPreview = page.querySelector<HTMLElement>("[data-post-slug-preview]");
  const wordCountLabel = page.querySelector<HTMLElement>("[data-post-word-count]");
  const bodyWrap = page.querySelector<HTMLElement>("[data-post-body-wrap]");
  const previewContainer = page.querySelector<HTMLElement>("[data-post-preview]");
  const previewToggle = page.querySelector<HTMLButtonElement>("[data-post-preview-toggle]");
  const generateSummaryButton = page.querySelector<HTMLButtonElement>("[data-generate-summary]");
  const tagChips = [...page.querySelectorAll<HTMLButtonElement>("[data-tag-suggestion]")];
  const formatButtons = [...page.querySelectorAll<HTMLButtonElement>("[data-md-format]")];
  const deleteDialog = page.querySelector<HTMLDialogElement>("[data-post-delete-dialog]")!;
  const deleteStatus = page.querySelector<HTMLElement>("[data-post-delete-status]")!;
  const idInput = form.elements.namedItem("id") as HTMLInputElement;
  const draftTokenInput = form.elements.namedItem("draftToken") as HTMLInputElement;
  const coverAssetInput = form.elements.namedItem("coverAssetId") as HTMLInputElement;
  const retainedAssetsInput = form.elements.namedItem("retainedAssetIds") as HTMLInputElement;
  const titleInput = form.elements.namedItem("title") as HTMLInputElement;
  const slugInput = form.elements.namedItem("slug") as HTMLInputElement;
  const categorySelect = form.elements.namedItem("category") as HTMLSelectElement;
  const tagsInput = form.elements.namedItem("tags") as HTMLInputElement;
  const descriptionInput = form.elements.namedItem("description") as HTMLTextAreaElement;
  const bodyInput = form.elements.namedItem("body") as HTMLTextAreaElement;
  const confirmDeleteButton = page.querySelector<HTMLButtonElement>("[data-post-delete-confirm]")!;
  let slugEditedManually = false;
  let editRequestId = 0;
  let previewActive = false;
  const contextActionQueue = new ContextActionQueue();
  let releaseImportLock: (() => void) | undefined;
  const deleteRequests = new LatestTargetRequest<string>();
  let activeDeleteRequest: TargetRequest<string> | undefined;

  const setStatus = (message: string, error = false) => {
    status.textContent = message;
    status.toggleAttribute("data-error", error);
  };

  const control = (name: string) =>
    form.elements.namedItem(name) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | null;

  const parseTags = (raw: string): string[] =>
    raw
      .split(/[,，\n]/)
      .map((tag) => tag.trim())
      .filter(Boolean);

  const syncTagChips = () => {
    const selected = new Set(parseTags(tagsInput.value).map((tag) => tag.toLowerCase()));
    for (const chip of tagChips) {
      const tag = chip.dataset.tagSuggestion ?? "";
      const active = selected.has(tag.toLowerCase());
      chip.setAttribute("aria-pressed", String(active));
    }
  };

  const syncSlugPreview = () => {
    if (!slugPreview) return;
    const slug = slugInput.value.trim();
    slugPreview.textContent = slug ? `/posts/${slug}/` : "/posts/自动生成/";
  };

  const syncWordCount = () => {
    if (!wordCountLabel) return;
    const { chars, minutes } = countMarkdownWords(bodyInput.value);
    wordCountLabel.textContent = chars > 0 ? `${chars} 字 · 约 ${minutes} 分钟阅读` : "0 字";
  };

  const setPreviewMode = (enabled: boolean) => {
    previewActive = enabled;
    if (bodyWrap) bodyWrap.hidden = enabled;
    if (previewContainer) {
      previewContainer.hidden = !enabled;
      if (enabled) {
        previewContainer.innerHTML = renderSafeMarkdownPreview(bodyInput.value);
      }
    }
    if (previewToggle) {
      previewToggle.setAttribute("aria-pressed", String(enabled));
      const label = previewToggle.querySelector("span");
      if (label) label.textContent = enabled ? "继续编辑" : "预览";
    }
  };

  const setValue = (name: string, value: unknown) => {
    const field = control(name);
    if (!field) return;
    if (field instanceof HTMLInputElement && field.type === "checkbox") {
      field.checked = Boolean(value);
      return;
    }
    if (name === "tags") {
      field.value = Array.isArray(value) ? value.join(", ") : "";
      return;
    }
    if (["publishedAt", "updatedAt"].includes(name)) {
      field.value = typeof value === "string" ? value.slice(0, 10) : "";
      return;
    }
    field.value = typeof value === "string" || typeof value === "number" ? String(value) : "";
  };

  const emitContext = (context: PostContext, assets?: PostAsset[]) => {
    postUploadCoordinator.activate(postContextKey(context));
    document.dispatchEvent(
      new CustomEvent("admin:post-context", {
        detail: { ...context, ...(assets ? { assets } : {}) },
      }),
    );
  };

  const emitRelativeImages = (relativeImages: string[]) => {
    document.dispatchEvent(
      new CustomEvent("admin:post-relative-images", {
        detail: { relativeImages },
      }),
    );
  };

  const currentContext = (): PostContext => ({
    ...(idInput.value ? { postId: idInput.value } : {}),
    draftToken: draftTokenInput.value,
  });

  const defaultDate = () => {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60_000;
    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
  };

  const selectDefaultCategory = () => {
    const firstValid = [...categorySelect.options].find((option) => option.value.trim() !== "");
    if (firstValid) categorySelect.value = firstValid.value;
  };

  const resetNewPost = () => {
    editRequestId += 1;
    form.reset();
    idInput.value = "";
    draftTokenInput.value = crypto.randomUUID();
    slugInput.value = `post-${defaultDate().replaceAll("-", "")}-${draftTokenInput.value.slice(0, 8)}`;
    coverAssetInput.value = "";
    retainedAssetsInput.value = "[]";
    selectDefaultCategory();
    setValue("publishedAt", defaultDate());
    setValue("draft", true);
    slugEditedManually = false;
    setPreviewMode(false);
    syncSlugPreview();
    syncTagChips();
    syncWordCount();
    if (editorTitle) editorTitle.textContent = "新增文章";
    if (contextLabel) contextLabel.textContent = "新草稿";
    setStatus("");
    emitContext(currentContext(), []);
    emitRelativeImages([]);
  };

  const cleanupDraft = async (draftToken: string) => {
    const response = await fetch(`/api/admin/post-assets/drafts/${draftToken}/`, {
      method: "DELETE",
    });
    const result = await readAdminJsonResponse(response, "草稿图片清理失败");
    if (!response.ok) throw new Error(formatAdminError(result, "草稿图片清理失败。"));
  };

  const contextActions = () =>
    [
      document.querySelector<HTMLButtonElement>("[data-create-record]"),
      document.querySelector<HTMLButtonElement>("[data-import-post]"),
      ...page.querySelectorAll<HTMLButtonElement>("[data-edit-record]"),
      page.querySelector<HTMLButtonElement>("[data-cancel-edit]"),
      page.querySelector<HTMLButtonElement>("[data-post-cover-browse]"),
      page.querySelector<HTMLButtonElement>("[data-post-inline-browse]"),
      page.querySelector<HTMLButtonElement>("[data-post-local-images-browse]"),
      page.querySelector<HTMLButtonElement>("[data-post-cover-remove]"),
      ...page.querySelectorAll<HTMLButtonElement>("[data-post-media-action]"),
      form.querySelector<HTMLButtonElement>("button[type='submit']"),
    ].filter((button): button is HTMLButtonElement => Boolean(button));

  const contextActionsLocked = () =>
    contextActionQueue.isLocked() || postUploadCoordinator.isPending();

  const updateContextActionState = () => {
    const locked = contextActionsLocked();
    for (const button of contextActions()) {
      button.setAttribute("aria-disabled", String(locked));
      if (!button.matches("[data-import-post]")) button.disabled = locked;
    }
    for (const input of page.querySelectorAll<HTMLInputElement>(
      "[data-post-cover-upload], [data-post-inline-upload], [data-post-local-images-upload]",
    )) {
      input.disabled = locked;
    }
    page
      .querySelector<HTMLElement>("[data-post-cover-dropzone]")
      ?.setAttribute("aria-disabled", String(locked));
    page.toggleAttribute("data-post-action-locked", locked);
  };

  postUploadCoordinator.subscribe(updateContextActionState);
  contextActionQueue.subscribe(updateContextActionState);

  document.addEventListener(
    "click",
    (event) => {
      if (!contextActionsLocked()) return;
      const target = event.target as HTMLElement;
      if (
        !target.closest(
          "[data-create-record], [data-import-post], [data-edit-record], [data-cancel-edit]",
        )
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setStatus(
        postUploadCoordinator.isPending()
          ? "请等待当前图片上传完成。"
          : "请等待当前导入或编辑操作完成。",
        true,
      );
    },
    true,
  );

  const changeContext = async (operation: () => void | Promise<void>) => {
    return contextActionQueue.enqueue(async () => {
      const version = postUploadCoordinator.currentVersion();
      const context = currentContext();
      await preparePostContextChange(postUploadCoordinator, version, context, cleanupDraft);
      await operation();
    });
  };

  const populatePost = (post: PostRecord, preserveDefaultCategory = false) => {
    const fallbackCategory = categorySelect.value;
    for (const name of [
      "slug",
      "title",
      "description",
      "body",
      "publishedAt",
      "updatedAt",
      "draft",
      "category",
      "tags",
      "cover",
      "coverAlt",
      "featured",
      "series",
      "canonicalUrl",
    ]) {
      setValue(name, post[name]);
    }
    if (preserveDefaultCategory && !categorySelect.value && fallbackCategory) {
      categorySelect.value = fallbackCategory;
    }
    if (!control("publishedAt")?.value) {
      setValue("publishedAt", defaultDate());
    }
    syncSlugPreview();
    syncTagChips();
    syncWordCount();
  };

  const editPost = async (postId: string) => {
    const requestId = ++editRequestId;
    setStatus("正在读取文章与图库…");
    const [postResponse, assetsResponse] = await Promise.all([
      fetch(`/api/admin/posts/${postId}/`),
      fetch(`/api/admin/posts/${postId}/assets/`),
    ]);
    const postResult = await readAdminJsonResponse<PostRecord>(postResponse, "文章读取失败");
    const assetsResult = await readAdminJsonResponse<PostAsset[]>(
      assetsResponse,
      "文章图库读取失败",
    );
    if (requestId !== editRequestId) return;
    if (!postResponse.ok) throw new Error(formatAdminError(postResult, "文章读取失败。"));
    if (!assetsResponse.ok) throw new Error(formatAdminError(assetsResult, "文章图库读取失败。"));

    const post = postResult.data ?? {};
    const assets = assetsResult.data ?? [];
    form.reset();
    idInput.value = postId;
    draftTokenInput.value = crypto.randomUUID();
    populatePost(post);
    retainedAssetsInput.value = JSON.stringify(assets.map(({ id }) => id));
    coverAssetInput.value = assets.find(({ usages }) => usages.includes("cover"))?.id ?? "";
    slugEditedManually = true;
    setPreviewMode(false);
    if (editorTitle) editorTitle.textContent = `编辑：${String(post.title ?? "文章")}`;
    if (contextLabel) contextLabel.textContent = "已保存文章";
    emitContext(currentContext(), assets);
    setStatus("");
    titleInput.focus();
  };

  const optionalValue = (name: string) => control(name)?.value.trim() || undefined;

  const serializePost = () => {
    const rawTags = parseTags(tagsInput.value);
    const cover = optionalValue("cover");
    const defaults = resolvePostSubmitDefaults({
      slug: slugInput.value,
      title: titleInput.value,
      description: descriptionInput.value,
      body: bodyInput.value,
      category: categorySelect.value,
      tags: rawTags,
      cover,
      coverAlt: optionalValue("coverAlt"),
      draftToken: draftTokenInput.value,
    });
    if (!slugInput.value.trim()) {
      slugInput.value = defaults.slug;
      syncSlugPreview();
    }
    const media = buildPostMediaPayload({
      draftToken: draftTokenInput.value,
      coverAssetId: coverAssetInput.value,
      retainedAssetIds: retainedAssetsInput.value,
    });
    return {
      slug: defaults.slug,
      title: titleInput.value.trim(),
      description: defaults.description,
      body: bodyInput.value,
      publishedAt: control("publishedAt")?.value || defaultDate(),
      ...(optionalValue("updatedAt") ? { updatedAt: optionalValue("updatedAt") } : {}),
      draft: (control("draft") as HTMLInputElement).checked,
      category: categorySelect.value.trim(),
      tags: defaults.tags,
      ...(cover ? { cover } : {}),
      ...(defaults.coverAlt ? { coverAlt: defaults.coverAlt } : {}),
      featured: (control("featured") as HTMLInputElement).checked,
      ...(optionalValue("series") ? { series: optionalValue("series") } : {}),
      ...(optionalValue("canonicalUrl") ? { canonicalUrl: optionalValue("canonicalUrl") } : {}),
      ...media,
    };
  };

  const applyMarkdownFormat = (action: MarkdownFormatAction) => {
    if (previewActive) setPreviewMode(false);
    const start = bodyInput.selectionStart ?? bodyInput.value.length;
    const end = bodyInput.selectionEnd ?? start;
    const selected = bodyInput.value.slice(start, end);
    const before = bodyInput.value.slice(0, start);
    const needsNewline = before.length > 0 && !before.endsWith("\n");

    let replacement = "";
    let selectStartOffset = 0;
    let selectLength = 0;

    switch (action) {
      case "h2": {
        const prefix = `${needsNewline ? "\n" : ""}## `;
        const content = selected || "小节标题";
        replacement = `${prefix}${content}`;
        selectStartOffset = prefix.length;
        selectLength = content.length;
        break;
      }
      case "bold": {
        const content = selected || "加粗文字";
        replacement = `**${content}**`;
        selectStartOffset = 2;
        selectLength = content.length;
        break;
      }
      case "italic": {
        const content = selected || "斜体文字";
        replacement = `*${content}*`;
        selectStartOffset = 1;
        selectLength = content.length;
        break;
      }
      case "quote": {
        const prefix = `${needsNewline ? "\n" : ""}> `;
        const content = selected || "引用内容";
        replacement = `${prefix}${content.replaceAll("\n", "\n> ")}`;
        selectStartOffset = prefix.length;
        selectLength = replacement.length - prefix.length;
        break;
      }
      case "code": {
        const content = selected || "code";
        replacement = `\`${content}\``;
        selectStartOffset = 1;
        selectLength = content.length;
        break;
      }
      case "codeblock": {
        const prefix = `${needsNewline ? "\n" : ""}\`\`\`ts\n`;
        const content = selected || "// 代码内容";
        replacement = `${prefix}${content}\n\`\`\``;
        selectStartOffset = prefix.length;
        selectLength = content.length;
        break;
      }
      case "link": {
        const label = selected || "链接文字";
        replacement = `[${label}](https://)`;
        selectStartOffset = label.length + 3;
        selectLength = 8;
        break;
      }
    }

    bodyInput.setRangeText(replacement, start, end, "end");
    bodyInput.focus();
    bodyInput.setSelectionRange(
      start + selectStartOffset,
      start + selectStartOffset + selectLength,
    );
    bodyInput.dispatchEvent(new Event("input", { bubbles: true }));
  };

  titleInput.addEventListener("input", () => {
    slugInput.value = nextSlugValue(slugInput.value, titleInput.value, slugEditedManually);
    syncSlugPreview();
  });
  slugInput.addEventListener("input", () => {
    slugEditedManually = true;
    syncSlugPreview();
  });
  tagsInput.addEventListener("input", syncTagChips);
  bodyInput.addEventListener("input", () => {
    syncWordCount();
    if (previewActive && previewContainer) {
      previewContainer.innerHTML = renderSafeMarkdownPreview(bodyInput.value);
    }
  });
  bodyInput.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    event.preventDefault();
    const start = bodyInput.selectionStart ?? bodyInput.value.length;
    const end = bodyInput.selectionEnd ?? start;
    bodyInput.setRangeText("  ", start, end, "end");
    bodyInput.dispatchEvent(new Event("input", { bubbles: true }));
  });

  for (const chip of tagChips) {
    chip.addEventListener("click", () => {
      const tag = chip.dataset.tagSuggestion?.trim();
      if (!tag) return;
      const current = parseTags(tagsInput.value);
      const existsIndex = current.findIndex((item) => item.toLowerCase() === tag.toLowerCase());
      if (existsIndex >= 0) {
        current.splice(existsIndex, 1);
      } else if (current.length < 8) {
        current.push(tag);
      }
      tagsInput.value = current.join(", ");
      syncTagChips();
    });
  }

  generateSummaryButton?.addEventListener("click", () => {
    const summary = extractPlainTextSummary(bodyInput.value);
    if (!summary) {
      setStatus("请先输入正文内容再提取摘要。", true);
      return;
    }
    descriptionInput.value = summary;
    setStatus("已从正文自动提取摘要。");
  });

  previewToggle?.addEventListener("click", () => {
    setPreviewMode(!previewActive);
  });

  for (const button of formatButtons) {
    button.addEventListener("click", () => {
      const action = button.dataset.mdFormat as MarkdownFormatAction | undefined;
      if (action) applyMarkdownFormat(action);
    });
  }

  if (composePanel) {
    const hasMarkdownFile = (transfer: DataTransfer | null): File | undefined => {
      const files = [...(transfer?.files ?? [])];
      return files.find((file) => /\.(md|markdown)$/i.test(file.name));
    };

    for (const eventName of ["dragenter", "dragover"]) {
      composePanel.addEventListener(eventName, (event) => {
        const dragEvent = event as DragEvent;
        if (!dragEvent.dataTransfer?.types.includes("Files")) return;
        const target = dragEvent.target as HTMLElement | null;
        if (target?.closest("[data-post-cover-dropzone], [data-post-local-images]")) return;
        const types = [...(dragEvent.dataTransfer.items ?? [])].map((item) => item.type);
        const looksLikeMarkdown =
          Boolean(hasMarkdownFile(dragEvent.dataTransfer)) ||
          types.some((type) => type.includes("markdown") || type === "text/plain" || type === "");
        if (looksLikeMarkdown && !target?.closest("textarea[data-body]")) {
          dragEvent.preventDefault();
          composePanel.setAttribute("data-dragging-md", "");
        }
      });
    }

    composePanel.addEventListener("dragleave", (event) => {
      const dragEvent = event as DragEvent;
      if (!composePanel.contains(dragEvent.relatedTarget as Node | null)) {
        composePanel.removeAttribute("data-dragging-md");
      }
    });

    composePanel.addEventListener("drop", (event) => {
      const dragEvent = event as DragEvent;
      composePanel.removeAttribute("data-dragging-md");
      const markdownFile = hasMarkdownFile(dragEvent.dataTransfer);
      if (!markdownFile) return;
      dragEvent.preventDefault();
      if (contextActionsLocked()) {
        setStatus("请等待当前操作完成后再导入 Markdown。", true);
        return;
      }
      document.dispatchEvent(
        new CustomEvent("admin:post-import-file", { detail: { file: markdownFile } }),
      );
    });
  }

  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      if (!page.contains(document.activeElement)) return;
      event.preventDefault();
      form.requestSubmit();
    }
  });

  document
    .querySelector<HTMLElement>("[data-create-record]")
    ?.addEventListener("click", async () => {
      try {
        await changeContext(() => {
          resetNewPost();
          titleInput.focus();
        });
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "新建文章失败。", true);
      }
    });

  page.querySelector<HTMLElement>("[data-cancel-edit]")?.addEventListener("click", async () => {
    try {
      setStatus("正在清理未保存图片…");
      await changeContext(() => {
        resetNewPost();
        titleInput.focus();
      });
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "草稿清理失败。", true);
    }
  });

  document.addEventListener("admin:post-import-started", () => {
    releaseImportLock?.();
    releaseImportLock = contextActionQueue.acquire();
  });

  document.addEventListener("admin:post-import-finished", () => {
    releaseImportLock?.();
    releaseImportLock = undefined;
  });

  document.addEventListener("admin:post-imported", (event) => {
    const detail = (event as CustomEvent<{ post?: PostRecord; relativeImages?: string[] }>).detail;
    if (!detail?.post) return;
    void changeContext(() => {
      resetNewPost();
      populatePost(detail.post!, true);
      slugEditedManually = true;
      if (editorTitle) editorTitle.textContent = "检查导入内容";
      titleInput.focus();
    })
      .then(() => {
        const relativeImages = Array.isArray(detail.relativeImages) ? detail.relativeImages : [];
        emitRelativeImages(relativeImages);
        setStatus(
          relativeImages.length > 0
            ? `已导入 Markdown，检测到 ${relativeImages.length} 个本地图片路径，可在正文上方一键选图自动替换。`
            : "Markdown 已填入编辑器，确认后即可保存。",
        );
      })
      .catch((error: unknown) => {
        setStatus(error instanceof Error ? error.message : "导入内容切换失败。", true);
      });
  });

  page.addEventListener("click", async (event) => {
    const target = event.target as HTMLElement;
    const editButton = target.closest<HTMLButtonElement>("[data-edit-record]");
    const deleteButton = target.closest<HTMLButtonElement>("[data-delete-record]");
    if (editButton?.dataset.editRecord) {
      try {
        await changeContext(() => editPost(editButton.dataset.editRecord!));
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "文章读取失败。", true);
      }
    }
    if (deleteButton?.dataset.deleteRecord) {
      const request = deleteRequests.begin(deleteButton.dataset.deleteRecord);
      activeDeleteRequest = undefined;
      confirmDeleteButton.disabled = true;
      deleteButton.disabled = true;
      deleteButton.setAttribute("aria-busy", "true");
      deleteStatus.textContent = "正在计算图片影响…";
      deleteStatus.removeAttribute("data-error");
      try {
        const response = await fetch(`/api/admin/posts/${request.target}/delete-preview/`);
        const result = await readAdminJsonResponse<{ exclusive: number; shared: number }>(
          response,
          "删除预览读取失败",
        );
        if (!response.ok) throw new Error(formatAdminError(result, "删除预览读取失败。"));
        if (deleteRequests.target(request) === undefined) return;
        const preview = result.data ?? { exclusive: 0, shared: 0 };
        page.querySelector<HTMLElement>("[data-post-delete-exclusive]")!.textContent = String(
          preview.exclusive,
        );
        page.querySelector<HTMLElement>("[data-post-delete-shared]")!.textContent = String(
          preview.shared,
        );
        deleteStatus.textContent = "";
        activeDeleteRequest = request;
        confirmDeleteButton.disabled = false;
        deleteDialog.showModal();
      } catch (error) {
        if (deleteRequests.target(request) !== undefined) {
          deleteRequests.invalidate();
          setStatus(error instanceof Error ? error.message : "删除预览读取失败。", true);
        }
      } finally {
        deleteButton.disabled = false;
        deleteButton.removeAttribute("aria-busy");
      }
    }
  });

  confirmDeleteButton.addEventListener("click", async (event) => {
    const request = activeDeleteRequest;
    const postId = request ? deleteRequests.target(request) : undefined;
    if (!request || !postId) return;
    const button = event.currentTarget as HTMLButtonElement;
    button.disabled = true;
    deleteStatus.textContent = "正在删除文章并整理图片…";
    try {
      const response = await fetch(`/api/admin/posts/${postId}/`, { method: "DELETE" });
      const result = await readAdminJsonResponse(response, "文章删除失败");
      if (!response.ok) throw new Error(formatAdminError(result, "文章删除失败。"));
      deleteRequests.complete(request);
      activeDeleteRequest = undefined;
      deleteStatus.textContent = "已删除，正在刷新…";
      window.location.reload();
    } catch (error) {
      deleteStatus.textContent = error instanceof Error ? error.message : "文章删除失败。";
      deleteStatus.setAttribute("data-error", "");
      button.disabled = false;
    }
  });

  deleteDialog.addEventListener("close", () => {
    confirmDeleteButton.disabled = true;
    if (!activeDeleteRequest) return;
    deleteRequests.invalidate();
    activeDeleteRequest = undefined;
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (contextActionQueue.isLocked()) {
      setStatus("请等待当前导入或编辑操作完成。", true);
      return;
    }
    try {
      await contextActionQueue.enqueue(async () => {
        const version = postUploadCoordinator.currentVersion();
        setStatus(
          postUploadCoordinator.isPending(version)
            ? "正在等待图片上传完成…"
            : "正在保存文章与图片关系…",
        );
        await postUploadCoordinator.waitForReady(version);
        setStatus("正在保存文章与图片关系…");
        const postId = idInput.value;
        const response = await fetch(postId ? `/api/admin/posts/${postId}/` : "/api/admin/posts/", {
          method: postId ? "PUT" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(serializePost()),
        });
        const result = await readAdminJsonResponse(response, "文章保存失败");
        if (!response.ok) throw new Error(formatAdminError(result, "文章保存失败。"));
        setStatus("已保存，正在刷新…");
        window.location.reload();
      });
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "文章保存失败。", true);
    }
  });

  resetNewPost();
  queueMicrotask(() => emitContext(currentContext(), []));
  updateContextActionState();
}
