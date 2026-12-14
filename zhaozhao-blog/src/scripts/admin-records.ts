import { compressArticleImage } from "../lib/admin/article-image-compression";
import { formatAdminError, readAdminJsonResponse } from "../lib/admin/http-client";
import { normalizeAutoSlug } from "../lib/admin/post-authoring";

type FieldType = "text" | "textarea" | "tags" | "checkbox" | "date";
type FieldConfig = { name: string; type: FieldType; optional?: boolean };
type ResourceConfig = {
  endpoint: string;
  fields: FieldConfig[];
  confirmName: string;
  order?: boolean;
};

const page = document.querySelector<HTMLElement>("[data-record-page]");

if (page) {
  const configElement = document.querySelector<HTMLScriptElement>("[data-record-config]");
  const config = JSON.parse(configElement?.textContent ?? "{}") as ResourceConfig;
  const form = page.querySelector<HTMLFormElement>("[data-record-form]")!;
  const status = page.querySelector<HTMLElement>("[data-record-status]")!;
  const idInput = form.elements.namedItem("id") as HTMLInputElement;
  const title = page.querySelector<HTMLElement>("[data-editor-title]");
  const titleField = form.elements.namedItem("title") as HTMLInputElement | null;
  const slugField = form.elements.namedItem("slug") as HTMLInputElement | null;
  const dateField = form.elements.namedItem("date") as HTMLInputElement | null;
  const coverField = form.elements.namedItem("cover") as HTMLInputElement | null;
  const slugPreview = page.querySelector<HTMLElement>("[data-record-slug-preview]");
  const coverUploader = page.querySelector<HTMLElement>("[data-record-cover-uploader]");
  const coverFileInput = page.querySelector<HTMLInputElement>("[data-record-cover-upload]");
  const coverImage = page.querySelector<HTMLImageElement>("[data-record-cover-image]");
  const coverEmpty = page.querySelector<HTMLElement>("[data-record-cover-empty]");
  const coverClearButton = page.querySelector<HTMLButtonElement>("[data-record-cover-clear]");
  const coverStatus = page.querySelector<HTMLElement>("[data-record-cover-status]");
  let slugEditedManually = false;
  let draftSeed = crypto.randomUUID();

  const setStatus = (message: string, error = false) => {
    status.textContent = message;
    status.toggleAttribute("data-error", error);
  };

  const setCoverStatus = (message: string, error = false) => {
    if (!coverStatus) return;
    coverStatus.textContent = message;
    coverStatus.toggleAttribute("data-error", error);
  };

  const defaultDate = () => {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60_000;
    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
  };

  const syncSlugPreview = () => {
    if (!slugPreview || !slugField) return;
    const slug = slugField.value.trim();
    slugPreview.textContent = slug ? `/projects/${slug}/` : "/projects/自动生成/";
  };

  const renderCoverPreview = () => {
    if (!coverField || !coverImage || !coverEmpty) return;
    const url = coverField.value.trim();
    if (url) {
      coverImage.src = url;
      coverImage.hidden = false;
      coverEmpty.hidden = true;
    } else {
      coverImage.removeAttribute("src");
      coverImage.hidden = true;
      coverEmpty.hidden = false;
    }
  };

  const resetForm = () => {
    form.reset();
    idInput.value = "";
    draftSeed = crypto.randomUUID();
    slugEditedManually = false;
    if (slugField) {
      slugField.value = normalizeAutoSlug("", draftSeed);
    }
    if (dateField && !dateField.value) {
      dateField.value = defaultDate();
    }
    if (coverField) coverField.value = "";
    if (title) title.textContent = "新增内容";
    syncSlugPreview();
    renderCoverPreview();
    setCoverStatus("");
    setStatus("");
  };

  const populate = (record: Record<string, unknown>) => {
    resetForm();
    idInput.value = String(record.id ?? "");
    slugEditedManually = true;
    if (title) title.textContent = `编辑：${String(record.name ?? record.title ?? "内容")}`;
    for (const field of config.fields) {
      const control = form.elements.namedItem(field.name) as
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLSelectElement
        | null;
      if (!control) continue;
      const value = record[field.name];
      if (field.type === "checkbox" && control instanceof HTMLInputElement) {
        control.checked = Boolean(value);
      } else if (field.type === "tags") {
        control.value = Array.isArray(value) ? value.join(", ") : "";
      } else if (field.type === "date") {
        control.value = typeof value === "string" ? value.slice(0, 10) : "";
      } else {
        control.value = typeof value === "string" || typeof value === "number" ? String(value) : "";
      }
    }
    syncSlugPreview();
    renderCoverPreview();
    form.querySelector<HTMLElement>("input:not([type='hidden']), textarea, select")?.focus();
  };

  const serialize = () => {
    if (slugField && !slugField.value.trim()) {
      slugField.value = normalizeAutoSlug(titleField?.value ?? "", draftSeed);
      syncSlugPreview();
    }
    const result: Record<string, unknown> = {};
    for (const field of config.fields) {
      const control = form.elements.namedItem(field.name) as
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLSelectElement
        | null;
      if (!control) continue;
      if (field.type === "checkbox" && control instanceof HTMLInputElement) {
        result[field.name] = control.checked;
        continue;
      }
      const value = control.value.trim();
      if (!value && field.optional) continue;
      result[field.name] =
        field.type === "tags"
          ? value
              .split(/[,，\n]/)
              .map((item) => item.trim())
              .filter(Boolean)
          : value;
    }
    return result;
  };

  const uploadRecordCover = async (file: File) => {
    if (!coverField) return;
    setCoverStatus(`正在压缩并上传 ${file.name}…`);
    try {
      const compressed = await compressArticleImage(file);
      const body = new FormData();
      body.append("file", compressed.file);
      const response = await fetch("/api/admin/media/", { method: "POST", body });
      const result = await readAdminJsonResponse<{ url: string }>(response, "封面上传失败");
      if (!response.ok || !result.data?.url) {
        throw new Error(formatAdminError(result, "封面上传失败。"));
      }
      coverField.value = result.data.url;
      renderCoverPreview();
      setCoverStatus("封面已上传，保存项目后生效。");
    } catch (error) {
      setCoverStatus(error instanceof Error ? error.message : "封面上传失败。", true);
    } finally {
      if (coverFileInput) coverFileInput.value = "";
    }
  };

  titleField?.addEventListener("input", () => {
    if (!slugField || slugEditedManually) return;
    slugField.value = normalizeAutoSlug(titleField.value, draftSeed);
    syncSlugPreview();
  });

  slugField?.addEventListener("input", () => {
    slugEditedManually = true;
    syncSlugPreview();
  });

  coverFileInput?.addEventListener("change", () => {
    const file = coverFileInput.files?.[0];
    if (file) void uploadRecordCover(file);
  });

  coverClearButton?.addEventListener("click", () => {
    if (!coverField) return;
    coverField.value = "";
    renderCoverPreview();
    setCoverStatus("");
  });

  if (coverUploader) {
    for (const eventName of ["dragenter", "dragover"]) {
      coverUploader.addEventListener(eventName, (event) => {
        event.preventDefault();
        coverUploader.setAttribute("data-dragging", "");
      });
    }
    for (const eventName of ["dragleave", "drop"]) {
      coverUploader.addEventListener(eventName, (event) => {
        event.preventDefault();
        coverUploader.removeAttribute("data-dragging");
      });
    }
    coverUploader.addEventListener("drop", (event) => {
      const file = event.dataTransfer?.files[0];
      if (file?.type.startsWith("image/")) void uploadRecordCover(file);
    });
  }

  document.querySelector<HTMLElement>("[data-create-record]")?.addEventListener("click", () => {
    resetForm();
    form.querySelector<HTMLElement>("input:not([type='hidden']), textarea, select")?.focus();
  });
  page.querySelector<HTMLElement>("[data-cancel-edit]")?.addEventListener("click", resetForm);

  page.addEventListener("click", async (event) => {
    const target = event.target as HTMLElement;
    const edit = target.closest<HTMLButtonElement>("[data-edit-record]");
    const remove = target.closest<HTMLButtonElement>("[data-delete-record]");
    const move = target.closest<HTMLButtonElement>("[data-move-record]");
    try {
      if (edit) {
        setStatus("正在读取…");
        const response = await fetch(`${config.endpoint}/${edit.dataset.editRecord}/`);
        const result = await readAdminJsonResponse<Record<string, unknown>>(response, "读取失败");
        if (!response.ok || !result.data) throw new Error(formatAdminError(result, "读取失败。"));
        populate(result.data);
        setStatus("");
      }
      if (remove) {
        if (!window.confirm(`确定删除这条${config.confirmName}吗？`)) return;
        const response = await fetch(`${config.endpoint}/${remove.dataset.deleteRecord}/`, {
          method: "DELETE",
        });
        const result = await readAdminJsonResponse(response, "删除失败");
        if (!response.ok) throw new Error(formatAdminError(result, "删除失败。"));
        window.location.reload();
      }
      if (move && config.order) {
        const rows = [...page.querySelectorAll<HTMLElement>("[data-record-id]")];
        const current = rows.findIndex((row) => row.dataset.recordId === move.dataset.moveRecord);
        const next = move.dataset.direction === "up" ? current - 1 : current + 1;
        if (current < 0 || next < 0 || next >= rows.length) return;
        [rows[current], rows[next]] = [rows[next], rows[current]];
        const response = await fetch(`${config.endpoint}/order/`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids: rows.map((row) => row.dataset.recordId) }),
        });
        const result = await readAdminJsonResponse(response, "排序失败");
        if (!response.ok) throw new Error(formatAdminError(result, "排序失败。"));
        window.location.reload();
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "操作失败。", true);
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector<HTMLButtonElement>("button[type='submit']");
    if (submit) submit.disabled = true;
    setStatus("正在保存…");
    try {
      const id = idInput.value;
      const response = await fetch(id ? `${config.endpoint}/${id}/` : `${config.endpoint}/`, {
        method: id ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(serialize()),
      });
      const result = await readAdminJsonResponse(response, "保存失败");
      if (!response.ok) throw new Error(formatAdminError(result, "保存失败。"));
      setStatus("已保存，正在刷新…");
      window.location.reload();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "保存失败。", true);
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  resetForm();
}
