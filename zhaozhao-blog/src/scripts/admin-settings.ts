import {
  type ArticleImageCompressionResult,
  compressArticleImage,
} from "../lib/admin/article-image-compression";
import {
  avatarAcceptTypes,
  formatAvatarCompressionSummary,
  resolveSettingImageUrl,
  shouldSyncSharedAvatar,
  validateAvatarFile,
} from "../lib/admin/avatar-settings";

type JsonObject = Record<string, unknown>;
type ApiResponse<T> = {
  data?: T;
  error?: string;
  fieldErrors?: Record<string, string[]>;
};

const editor = document.querySelector<HTMLElement>("[data-setting-editor]");
const form = document.querySelector<HTMLFormElement>("[data-setting-form]");
const status = document.querySelector<HTMLElement>("[data-setting-status]");
const submitButton = form?.querySelector<HTMLButtonElement>('button[type="submit"]') ?? null;
const tabs = [...document.querySelectorAll<HTMLButtonElement>("[data-setting-key]")];
let activeKey = tabs[0]?.dataset.settingKey ?? "profile";
let activeValue: unknown;
let sharedProfileValue: JsonObject | null = null;
let sharedAvatarInput: HTMLInputElement | null = null;
let activeLoadVersion = 0;
let pendingUploads = 0;

const fieldLabels: Record<string, string> = {
  name: "昵称",
  siteTitle: "站点副标题",
  description: "站点简介",
  bio: "个人简介",
  avatar: "头像路径",
  occupation: "职业 / 身份",
  location: "所在地",
  motto: "个性签名",
  email: "联系邮箱",
  website: "个人网站",
  seoDescription: "搜索摘要",
  eyebrow: "英文眉题",
  title: "标题",
  weatherNotes: "天气寄语",
  music: "音乐文案",
  clear: "晴朗",
  cloudy: "多云",
  rain: "下雨",
  snow: "下雪",
  storm: "雷暴",
  fallback: "不可用时",
  emptyTitle: "空状态标题",
  emptyDescription: "空状态说明",
  openLabel: "网易云外链文字",
};

function titleFor(key: string) {
  return fieldLabels[key] ?? key.replaceAll("_", " ");
}

function controlIdFor(path: Array<string | number>) {
  const safePath = path
    .map((segment) => {
      const value = String(segment);
      const safeValue = value.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "field";
      return `${typeof segment === "number" ? "number" : "string"}-${value.length}-${safeValue}`;
    })
    .join("--");
  return `admin-setting-${safePath}`;
}

function messageFrom(result: ApiResponse<unknown>, fallback: string): string {
  const details = Object.values(result.fieldErrors ?? {})
    .flat()
    .filter(Boolean)
    .join(" ");
  return details || result.error || fallback;
}

function setFormStatus(message: string, isError = false) {
  if (!status) return;
  status.textContent = message;
  status.toggleAttribute("data-error", isError);
}

function syncSubmitLock() {
  if (!submitButton) return;
  submitButton.disabled = pendingUploads > 0;
}

function updateDocumentFavicons(avatarPath: string) {
  const href = resolveSettingImageUrl(avatarPath);
  if (!href) return;
  for (const link of document.querySelectorAll<HTMLLinkElement>(
    'link[rel="icon"], link[rel="apple-touch-icon"]',
  )) {
    link.href = href;
  }
}

async function prepareImageUpload(file: File): Promise<ArticleImageCompressionResult> {
  try {
    return await compressArticleImage(file);
  } catch {
    return {
      file,
      originalBytes: file.size,
      compressed: false,
      animationPreserved: file.type.toLowerCase() === "image/gif",
    };
  }
}

async function uploadSettingMedia(file: File) {
  const prepared = await prepareImageUpload(file);
  const body = new FormData();
  body.set("file", prepared.file);
  const response = await fetch("/api/admin/media/", { method: "POST", body });
  const result = (await response.json()) as ApiResponse<{ url?: string }>;
  if (!response.ok || !result.data?.url) {
    throw new Error(messageFrom(result, "图片上传失败。"));
  }
  return {
    url: result.data.url,
    compression: prepared,
  };
}

interface ImageUploaderOptions {
  variant: "avatar" | "image";
  control: HTMLInputElement | HTMLTextAreaElement;
  pathLabelText: string;
  buttonText: string;
  helperText: string;
  previewAlt: string;
  emptyText: string;
  loadVersion: number;
  uploadScope: string;
}

function createImageUploader({
  variant,
  control,
  pathLabelText,
  buttonText,
  helperText,
  previewAlt,
  emptyText,
  loadVersion,
  uploadScope,
}: ImageUploaderOptions): HTMLElement {
  const container = document.createElement("div");
  container.className = variant === "avatar" ? "admin-avatar-uploader" : "admin-image-uploader";
  container.dataset.mediaUploader = uploadScope;

  const preview = document.createElement("div");
  preview.className = variant === "avatar" ? "admin-avatar-preview" : "admin-image-preview";
  preview.dataset.avatarPreview = variant === "avatar" ? uploadScope : "";

  const previewImg = document.createElement("img");
  previewImg.alt = previewAlt;
  previewImg.loading = "eager";
  previewImg.decoding = "async";
  if (variant === "avatar") {
    previewImg.dataset.avatarPreviewImage = uploadScope;
  } else {
    previewImg.dataset.imagePreviewImage = uploadScope;
  }

  const previewEmpty = document.createElement("p");
  previewEmpty.className = "admin-avatar-preview__empty";
  previewEmpty.textContent = emptyText;

  preview.append(previewImg, previewEmpty);

  const renderPreview = (sourceOverride?: string) => {
    const resolved = sourceOverride ?? resolveSettingImageUrl(control.value);
    if (resolved) {
      previewImg.src = resolved;
      previewImg.hidden = false;
      previewEmpty.hidden = true;
    } else {
      previewImg.removeAttribute("src");
      previewImg.hidden = true;
      previewEmpty.hidden = false;
    }
  };

  previewImg.addEventListener("error", () => {
    previewImg.hidden = true;
    previewEmpty.hidden = false;
  });
  previewImg.addEventListener("load", () => {
    previewImg.hidden = false;
    previewEmpty.hidden = true;
  });

  const controls = document.createElement("div");
  controls.className = "admin-avatar-controls";

  const helper = document.createElement("p");
  helper.className = "admin-avatar-helper";
  helper.textContent = helperText;

  const actions = document.createElement("div");
  actions.className = "admin-avatar-actions";

  const triggerButton = document.createElement("button");
  triggerButton.type = "button";
  triggerButton.className = "admin-button";
  triggerButton.textContent = buttonText;
  triggerButton.dataset.avatarUploadTrigger = uploadScope;

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.hidden = true;
  fileInput.accept = avatarAcceptTypes;
  fileInput.setAttribute("aria-label", buttonText);
  fileInput.dataset.avatarFileInput = uploadScope;

  triggerButton.addEventListener("click", () => {
    if (!triggerButton.disabled) fileInput.click();
  });

  const localStatus = document.createElement("p");
  localStatus.className = "admin-status admin-avatar-status";
  localStatus.setAttribute("aria-live", "polite");
  localStatus.dataset.avatarStatus = uploadScope;

  const setLocalStatus = (message: string, isError = false) => {
    localStatus.textContent = message;
    localStatus.toggleAttribute("data-error", isError);
  };

  let uploading = false;

  const setBusy = (busy: boolean) => {
    uploading = busy;
    triggerButton.disabled = busy;
    fileInput.disabled = busy;
    container.toggleAttribute("data-uploading", busy);
  };

  const handleFile = async (file: File | undefined) => {
    if (!file || uploading) return;
    const validationError = validateAvatarFile(file);
    if (validationError) {
      setLocalStatus(validationError, true);
      setFormStatus(validationError, true);
      fileInput.value = "";
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    renderPreview(objectUrl);
    setBusy(true);
    pendingUploads += 1;
    syncSubmitLock();
    setLocalStatus("正在处理并上传图片…");
    setFormStatus("正在上传图片…");

    try {
      const uploaded = await uploadSettingMedia(file);
      if (loadVersion !== activeLoadVersion) return;
      control.value = uploaded.url;
      renderPreview(uploaded.url);
      const summary = formatAvatarCompressionSummary(uploaded.compression);
      const successMessage =
        variant === "avatar"
          ? `新头像已上传${summary}，点击“保存当前区域”后生效。`
          : `图片已上传${summary}，点击“保存当前区域”后生效。`;
      setLocalStatus(successMessage);
      setFormStatus(successMessage);
    } catch (error) {
      if (loadVersion !== activeLoadVersion) return;
      renderPreview();
      const message = error instanceof Error ? error.message : "上传失败。";
      setLocalStatus(message, true);
      setFormStatus(message, true);
    } finally {
      URL.revokeObjectURL(objectUrl);
      fileInput.value = "";
      pendingUploads = Math.max(0, pendingUploads - 1);
      syncSubmitLock();
      if (loadVersion === activeLoadVersion) setBusy(false);
    }
  };

  fileInput.addEventListener("change", () => {
    void handleFile(fileInput.files?.[0]);
  });

  for (const eventName of ["dragenter", "dragover"]) {
    container.addEventListener(eventName, (event) => {
      event.preventDefault();
      if (!uploading) container.setAttribute("data-dragging", "");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    container.addEventListener(eventName, (event) => {
      event.preventDefault();
      container.removeAttribute("data-dragging");
    });
  }
  container.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files[0];
    if (file && !uploading) void handleFile(file);
  });

  control.addEventListener("input", () => {
    if (!uploading) renderPreview();
  });

  const pathField = document.createElement("div");
  pathField.className = "admin-field admin-avatar-path";
  const pathLabel = document.createElement("label");
  pathLabel.htmlFor = control.id;
  pathLabel.textContent = pathLabelText;
  pathField.append(pathLabel, control);

  actions.append(triggerButton, fileInput);
  controls.append(helper, actions, localStatus, pathField);
  container.append(preview, controls);
  renderPreview();
  return container;
}

function createControl(
  value: unknown,
  path: Array<string | number>,
  loadVersion: number,
): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = "admin-field";
  const fieldName = String(path.at(-1));
  wrapper.dataset.settingField = fieldName;
  const pathValue = JSON.stringify(path);
  if (typeof value === "boolean") {
    const label = document.createElement("label");
    label.className = "admin-field--check";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = value;
    input.dataset.settingPath = pathValue;
    input.dataset.valueKind = "boolean";
    label.append(input, document.createTextNode(titleFor(fieldName)));
    wrapper.append(label);
    return wrapper;
  }

  const complexArray = Array.isArray(value) && value.some((item) => typeof item === "object");
  const longText =
    typeof value === "string" &&
    (value.length > 80 ||
      value.includes("\n") ||
      ["description", "bio", "motto"].includes(fieldName));
  const array = Array.isArray(value);
  const control =
    complexArray || longText || array
      ? document.createElement("textarea")
      : document.createElement("input");
  const controlId = controlIdFor(path);
  control.id = controlId;
  control.dataset.settingPath = pathValue;
  control.dataset.valueKind = complexArray ? "json" : array ? "lines" : typeof value;
  control.value = complexArray
    ? JSON.stringify(value, null, 2)
    : array
      ? value.join("\n")
      : String(value ?? "");

  if (fieldName === "avatar" && control instanceof HTMLInputElement) {
    wrapper.classList.add("admin-field--avatar");
    const heading = document.createElement("span");
    heading.className = "admin-avatar-heading";
    heading.textContent = "站点与个人头像";
    wrapper.append(
      heading,
      createImageUploader({
        variant: "avatar",
        control,
        pathLabelText: "头像路径",
        buttonText: "上传图片替换头像",
        helperText:
          "显示在关于页、文章作者栏与站点图标。支持 JPEG、PNG、WebP 或 GIF（≤ 5 MiB），可拖放图片至此。",
        previewAlt: "当前头像预览",
        emptyText: "暂无头像预览",
        loadVersion,
        uploadScope: "profile-avatar",
      }),
    );
    return wrapper;
  }

  if (fieldName === "image" && control instanceof HTMLInputElement) {
    wrapper.classList.add("admin-field--media");
    wrapper.append(
      createImageUploader({
        variant: "image",
        control,
        pathLabelText: titleFor(fieldName),
        buttonText: "上传替换图片",
        helperText: "支持 JPEG、PNG、WebP 或 GIF（≤ 5 MiB），可拖放图片至此。",
        previewAlt: "当前插画预览",
        emptyText: "暂无图片预览",
        loadVersion,
        uploadScope: `image-${controlId}`,
      }),
    );
    return wrapper;
  }

  const label = document.createElement("label");
  label.textContent = titleFor(fieldName);
  label.htmlFor = controlId;
  if (control instanceof HTMLInputElement) {
    if (fieldName === "email") control.type = "email";
    if (fieldName === "website") control.type = "url";
  }
  if (complexArray) control.style.minBlockSize = "12rem";
  wrapper.append(label, control);
  return wrapper;
}

function createAboutAvatarGroup(avatarPath: string, loadVersion: number): HTMLElement {
  const fieldset = document.createElement("fieldset");
  fieldset.className = "admin-setting-group admin-setting-group--avatar";
  fieldset.dataset.aboutAvatarGroup = "";

  const legend = document.createElement("legend");
  legend.textContent = "关于页头像";

  const control = document.createElement("input");
  control.type = "text";
  control.id = "admin-setting-about-shared-avatar";
  control.value = avatarPath;
  control.dataset.sharedAvatarInput = "";
  sharedAvatarInput = control;

  fieldset.append(
    legend,
    createImageUploader({
      variant: "avatar",
      control,
      pathLabelText: "头像路径",
      buttonText: "上传图片替换头像",
      helperText:
        "与个人资料共用同一张头像；上传并保存后，关于页、文章作者栏与站点图标会同步更新。",
      previewAlt: "关于页当前头像预览",
      emptyText: "暂无头像预览",
      loadVersion,
      uploadScope: "about-avatar",
    }),
  );
  return fieldset;
}

function renderObject(
  value: JsonObject,
  loadVersion: number,
  path: Array<string | number> = [],
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const [key, item] of Object.entries(value)) {
    const nextPath = [...path, key];
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const fieldset = document.createElement("fieldset");
      fieldset.className = "admin-setting-group";
      const legend = document.createElement("legend");
      legend.textContent = titleFor(key);
      fieldset.append(legend, renderObject(item as JsonObject, loadVersion, nextPath));
      fragment.append(fieldset);
    } else {
      fragment.append(createControl(item, nextPath, loadVersion));
    }
  }
  return fragment;
}

function setAtPath(target: unknown, path: Array<string | number>, value: unknown) {
  let cursor = target as Record<string | number, unknown>;
  for (const segment of path.slice(0, -1))
    cursor = cursor[segment] as Record<string | number, unknown>;
  cursor[path.at(-1)!] = value;
}

async function fetchSetting(key: string): Promise<JsonObject> {
  const response = await fetch(`/api/admin/settings/${key}/`);
  const result = (await response.json()) as ApiResponse<JsonObject>;
  if (!response.ok || !result.data) {
    throw new Error(messageFrom(result, "读取设置失败。"));
  }
  return result.data;
}

async function saveSetting(key: string, payload: unknown): Promise<JsonObject> {
  const response = await fetch(`/api/admin/settings/${key}/`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = (await response.json()) as ApiResponse<JsonObject>;
  if (!response.ok || !result.data) {
    throw new Error(messageFrom(result, "保存失败。"));
  }
  return result.data;
}

async function loadSetting(key: string) {
  if (!editor || !status) return;
  const loadVersion = ++activeLoadVersion;
  setFormStatus("正在读取…");
  sharedAvatarInput = null;

  const [data, profileData] = await Promise.all([
    fetchSetting(key),
    key === "about" ? fetchSetting("profile") : Promise.resolve(null),
  ]);
  if (loadVersion !== activeLoadVersion) return;

  activeKey = key;
  activeValue = data;
  if (key === "profile") {
    sharedProfileValue = structuredClone(data);
  } else if (profileData) {
    sharedProfileValue = structuredClone(profileData);
  }

  editor.dataset.settingKey = key;
  const fragment = document.createDocumentFragment();
  if (key === "about") {
    const currentAvatar =
      typeof sharedProfileValue?.avatar === "string" ? sharedProfileValue.avatar : "";
    fragment.append(createAboutAvatarGroup(currentAvatar, loadVersion));
  }
  fragment.append(renderObject(data, loadVersion));
  editor.replaceChildren(fragment);
  for (const tab of tabs) {
    tab.setAttribute("aria-pressed", String(tab.dataset.settingKey === key));
  }
  setFormStatus("");
}

for (const tab of tabs) {
  tab.addEventListener("click", () => {
    const settingKey = tab.dataset.settingKey;
    if (!settingKey) return;
    loadSetting(settingKey).catch((error) => {
      setFormStatus(error instanceof Error ? error.message : "读取失败。", true);
    });
  });
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!editor || !status) return;
  if (pendingUploads > 0) {
    setFormStatus("图片正在上传，请等待上传完成后再保存。", true);
    return;
  }

  const next = structuredClone(activeValue);
  try {
    for (const control of editor.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      "[data-setting-path]",
    )) {
      const path = JSON.parse(control.dataset.settingPath!) as Array<string | number>;
      const kind = control.dataset.valueKind;
      let value: unknown = control.value;
      if (kind === "boolean" && control instanceof HTMLInputElement) value = control.checked;
      if (kind === "number") value = Number(control.value);
      if (kind === "lines")
        value = control.value
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
      if (kind === "json") value = JSON.parse(control.value);
      setAtPath(next, path, value);
    }

    const nextSharedAvatar = activeKey === "about" ? sharedAvatarInput?.value.trim() : undefined;
    if (activeKey === "about" && sharedAvatarInput && !nextSharedAvatar) {
      throw new Error("头像路径不能为空。");
    }

    setFormStatus("正在保存…");
    const saved = await saveSetting(activeKey, next);
    activeValue = saved;

    if (activeKey === "profile") {
      sharedProfileValue = structuredClone(saved);
      if (typeof saved.avatar === "string") updateDocumentFavicons(saved.avatar);
      for (const local of editor.querySelectorAll<HTMLElement>("[data-avatar-status]")) {
        local.textContent = "";
        local.removeAttribute("data-error");
      }
      setFormStatus("已保存，前台刷新后立即生效。");
      return;
    }

    const savedProfileAvatar =
      typeof sharedProfileValue?.avatar === "string" ? sharedProfileValue.avatar : undefined;
    if (activeKey === "about" && shouldSyncSharedAvatar(nextSharedAvatar, savedProfileAvatar)) {
      const latestProfile = await fetchSetting("profile");
      latestProfile.avatar = nextSharedAvatar!;
      const savedProfile = await saveSetting("profile", latestProfile);
      sharedProfileValue = structuredClone(savedProfile);
      if (typeof savedProfile.avatar === "string") {
        if (sharedAvatarInput) sharedAvatarInput.value = savedProfile.avatar;
        updateDocumentFavicons(savedProfile.avatar);
      }
      for (const local of editor.querySelectorAll<HTMLElement>("[data-avatar-status]")) {
        local.textContent = "";
        local.removeAttribute("data-error");
      }
      setFormStatus("已保存（含共享头像），前台刷新后立即生效。");
      return;
    }

    for (const local of editor.querySelectorAll<HTMLElement>("[data-avatar-status]")) {
      local.textContent = "";
      local.removeAttribute("data-error");
    }
    setFormStatus("已保存，前台刷新后立即生效。");
  } catch (error) {
    setFormStatus(error instanceof Error ? error.message : "保存失败。", true);
  }
});

loadSetting(activeKey).catch((error) => {
  setFormStatus(error instanceof Error ? error.message : "读取失败。", true);
});
