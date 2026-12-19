(() => {
  const bridge = window.TimsFormBridge;
  const mount = document.querySelector("#formWorkflowMount");
  const history = document.querySelector("#workflowHistory");
  const status = document.querySelector("#saveStatus");
  if (!bridge || !mount) return;

  const labels = {
    bonas: "የስራ ማስኬጃ ክፍያ ቅጽ",
    panishform: "የቅጣት ክፍያ ቅጽ",
    oil: "የነዳጅ ግዢ መሸፈኛ ቅጽ"
  };
  const controls = document.createElement("div");
  controls.className = "form-workflow-controls noprint";
  controls.innerHTML = `
    <select class="form-select form-select-sm workflow-inbox" aria-label="Incoming forms"><option value="">Incoming forms</option></select>
    <button class="btn btn-sm btn-outline-primary workflow-load" type="button"><i class="bi bi-inbox"></i> Open incoming</button>
    <select class="form-select form-select-sm workflow-outbox" aria-label="Sent or checked forms"><option value="">Sent or checked forms</option></select>
    <button class="btn btn-sm btn-outline-secondary workflow-open-sent" type="button"><i class="bi bi-folder2-open"></i> Open sent</button>
    <select class="form-select form-select-sm workflow-recipient" aria-label="Select a Director"><option value="">Select a Director</option></select>
    <button class="btn btn-sm btn-primary workflow-send" type="button"><i class="bi bi-pen"></i> Digitally sign &amp; send</button>
    <section class="workflow-review" hidden>
      <div class="workflow-review-meta"></div>
      <div class="workflow-trail"></div>
      <select class="form-select form-select-sm workflow-forward-to" aria-label="Select an approver"><option value="">Select an approver</option></select>
      <button class="btn btn-sm btn-outline-primary workflow-forward" type="button"><i class="bi bi-send-check"></i> Digitally sign &amp; send for approval</button>
      <button class="btn btn-sm btn-success workflow-approve" type="button"><i class="bi bi-patch-check"></i> Digitally sign &amp; approve</button>
    </section>
    <span class="workflow-status" role="status" aria-live="polite"></span>`;
  mount.append(controls);

  const inbox = controls.querySelector(".workflow-inbox");
  const outbox = controls.querySelector(".workflow-outbox");
  const recipient = controls.querySelector(".workflow-recipient");
  const forwardTo = controls.querySelector(".workflow-forward-to");
  const workflowStatus = controls.querySelector(".workflow-status");
  const review = controls.querySelector(".workflow-review");
  const pdfDownload = document.querySelector("#printForm, #printMemo, #printBtn");
  let pdfDownloadPending = false;
  let csrf = "";
  let activeWorkflow = null;
  let workflowRefreshPending = false;
  let directors = [];

  function showMessage(message, isError = false) {
    workflowStatus.textContent = message;
    workflowStatus.classList.toggle("error", isError);
    if (status && !isError) status.textContent = message;
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      cache: "no-store",
      credentials: "same-origin",
      ...options,
      headers: { ...(options.headers || {}) }
    });
    let body;
    try { body = await response.json(); } catch { body = {}; }
    if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
    return body;
  }

  function fillDirectors(select, directors, firstLabel) {
    select.replaceChildren(new Option(firstLabel, ""));
    directors.forEach(director => select.add(new Option(director.full_name, String(director.user_id))));
  }

  function renderHistory(workflow) {
    if (!history) return;
    history.replaceChildren();
    workflow.steps.forEach(step => {
      const line = document.createElement("div");
      const action = step.action_type === "sent"
        ? "Digitally signed and sent by"
        : step.action_type === "forwarded"
          ? "Digitally signed and checked by"
          : "Digitally signed and approved by";
      const date = document.createElement("time");
      date.textContent = step.created_at;
      const signer = document.createElement("strong");
      signer.textContent = `${action} ${step.signer_name}`;
      line.append(signer, date);
      history.append(line);
    });
    history.hidden = workflow.steps.length === 0;
  }

  async function downloadApprovedPdf() {
    if (!activeWorkflow || activeWorkflow.status !== "approved") {
      showMessage("Only approved forms can be downloaded as PDF.", true);
      return;
    }
    if (typeof window.html2pdf !== "function") {
      showMessage("PDF download is unavailable. Please reload the page and try again.", true);
      return;
    }
    if (pdfDownloadPending) return;

    pdfDownloadPending = true;
    pdfDownload.disabled = true;
    showMessage("Preparing approved PDF…");
    try {
      const paper = document.querySelector(".paper");
      if (!paper) throw new Error("The form content could not be found.");
      const copy = paper.cloneNode(true);
      const sourceInputs = paper.querySelectorAll("input");
      copy.querySelectorAll("input").forEach((input, index) => {
        const source = sourceInputs[index];
        if (source) {
          input.value = source.value;
          input.checked = source.checked;
          if (input.type === "checkbox" || input.type === "radio") {
            if (source.checked) input.setAttribute("checked", "");
            else input.removeAttribute("checked");
          } else {
            input.setAttribute("value", source.value);
          }
        }
      });
      const sourceTextareas = paper.querySelectorAll("textarea");
      copy.querySelectorAll("textarea").forEach((textarea, index) => {
        const source = sourceTextareas[index];
        if (source) {
          textarea.value = source.value;
          textarea.textContent = source.value;
        }
      });
      const sourceSelects = paper.querySelectorAll("select");
      copy.querySelectorAll("select").forEach((select, index) => {
        const source = sourceSelects[index];
        if (source) {
          select.value = source.value;
          [...select.options].forEach((option, optionIndex) => {
            if (source.options[optionIndex]?.selected) option.setAttribute("selected", "");
            else option.removeAttribute("selected");
          });
        }
      });
      copy.querySelectorAll(".noprint").forEach(element => element.remove());

      const options = {
        margin: bridge.formType === "oil" ? 7 : 12,
        filename: `tims-${bridge.formType}-${activeWorkflow.id}.pdf`,
        image: { type: "jpeg", quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff" },
        jsPDF: {
          unit: "mm",
          format: "a4",
          orientation: bridge.formType === "oil" ? "landscape" : "portrait"
        },
        pagebreak: { mode: ["css", "legacy"] }
      };
      await window.html2pdf().set(options).from(copy).save();
      showMessage("Approved PDF downloaded.");
    } catch (error) {
      showMessage(`PDF download failed: ${error.message}`, true);
    } finally {
      pdfDownloadPending = false;
      pdfDownload.disabled = !activeWorkflow || activeWorkflow.status !== "approved";
    }
  }

  function setWorkflowLocked(locked) {
    const paper = document.querySelector(".paper");
    const workflowMount = document.querySelector("#formWorkflowMount");
    const isWorkflowControl = element => workflowMount && workflowMount.contains(element);
    if (paper) {
      paper.classList.toggle("workflow-locked", locked);
      paper.querySelectorAll("input, textarea").forEach(field => {
        if (isWorkflowControl(field)) return;
        if (field.type === "checkbox" || field.type === "radio") field.disabled = locked;
        else field.readOnly = locked;
      });
      paper.querySelectorAll("[contenteditable]").forEach(field => {
        if (isWorkflowControl(field)) return;
        field.contentEditable = locked ? "false" : "true";
      });
      paper.querySelectorAll("button").forEach(button => {
        if (!isWorkflowControl(button)) button.disabled = locked;
      });
    }
    ["#addRow", "#removeRow", "#delRow", "#newForm", "#newMemo", "#clearAll", "#saveNow", "#savedForms", "#strike"]
      .forEach(selector => {
        const control = document.querySelector(selector);
        if (control) control.disabled = locked;
      });
  }

  function workflowRevision(workflow) {
    return `${workflow.updatedAt}|${workflow.status}|${workflow.recipientName || ""}|${workflow.steps.length}`;
  }

  async function showWorkflow(workflowId, force = false) {
    const result = await request(`form_workflow_api?action=workflow&id=${encodeURIComponent(workflowId)}`);
    const workflow = result.workflow;
    if (workflow.formType !== bridge.formType) throw new Error("This request belongs to a different form page.");
    if (!force && activeWorkflow && activeWorkflow.id === workflow.id
        && workflowRevision(activeWorkflow) === workflowRevision(workflow)) return;
    bridge.applyState(workflow.payload);
    setWorkflowLocked(true);
    activeWorkflow = workflow;
    document.body.classList.toggle("workflow-approved", workflow.status === "approved");
    if (pdfDownload) {
      const approved = workflow.status === "approved";
      pdfDownload.hidden = !approved;
      pdfDownload.disabled = !approved;
    }
    const reviewMeta = controls.querySelector(".workflow-review-meta");
    const trail = controls.querySelector(".workflow-trail");
    reviewMeta.textContent = `${labels[workflow.formType]} · Sent by ${workflow.senderName} · ${workflow.status === "approved" ? "Approved" : "Pending review"} · Document locked`;
    const trailText = workflow.steps.map(step => {
      if (step.action_type === "sent") return `Digitally signed and sent by ${step.signer_name}`;
      if (step.action_type === "forwarded") return `Digitally signed and checked by ${step.signer_name}`;
      return `Digitally signed and approved by ${step.signer_name}`;
    }).join("  →  ");
    trail.textContent = trailText;
    renderHistory(workflow);
    if (!workflow.steps.some(step => step.action_type === "forwarded")) {
      fillDirectors(forwardTo, directors.filter(director => Number(director.user_id) !== workflow.originalSenderId), "Select an approver");
    }
    review.hidden = !workflow.isCurrentRecipient || workflow.status !== "pending";
    const alreadyChecked = workflow.steps.some(step => step.action_type === "forwarded");
    controls.querySelector(".workflow-forward").hidden = !workflow.isCurrentRecipient || workflow.status !== "pending" || alreadyChecked;
    controls.querySelector(".workflow-forward-to").hidden = !workflow.isCurrentRecipient || workflow.status !== "pending" || alreadyChecked;
    controls.querySelector(".workflow-approve").hidden = !workflow.isCurrentRecipient || workflow.status !== "pending" || !alreadyChecked;
    recipient.hidden = true;
    controls.querySelector(".workflow-send").hidden = true;
    showMessage(workflow.status === "approved"
      ? "This form has been approved."
      : workflow.isCurrentRecipient
        ? alreadyChecked
          ? "Form checked. Digitally sign to approve it."
          : "This form is locked. Review it, then digitally sign and send it for approval."
        : `Form is with ${workflow.recipientName || "the selected Director"}.`);
  }

  async function refreshInbox() {
    const result = await request("form_workflow_api?action=inbox");
    const matching = result.inbox.filter(item => item.form_type === bridge.formType);
    inbox.replaceChildren(new Option(`Incoming ${labels[bridge.formType] || "forms"} (${matching.length})`, ""));
    matching.forEach(item => {
      const date = new Date(item.updated_at.replace(" ", "T"));
      const dateLabel = Number.isNaN(date.getTime()) ? item.updated_at : date.toLocaleString();
      const stage = Number(item.has_checked) ? "Awaiting approval" : "Awaiting check";
      inbox.add(new Option(`${stage} · ${item.sender_name} · ${dateLabel}`, String(item.workflow_id)));
    });
  }

  async function refreshOutbox() {
    const result = await request("form_workflow_api?action=outbox");
    const matching = result.outbox.filter(item => item.form_type === bridge.formType);
    outbox.replaceChildren(new Option(`Sent or checked forms (${matching.length})`, ""));
    matching.forEach(item => {
      const date = new Date(item.updated_at.replace(" ", "T"));
      const dateLabel = Number.isNaN(date.getTime()) ? item.updated_at : date.toLocaleString();
      const stage = item.workflow_status === "approved"
        ? "Approved"
        : Number(item.has_checked) ? "Awaiting approval" : "Awaiting check";
      const recipientName = item.recipient_name || "No current recipient";
      outbox.add(new Option(`${stage} · ${recipientName} · ${dateLabel}`, String(item.workflow_id)));
    });
  }

  async function loadWorkflow() {
    if (!inbox.value) return showMessage("Choose an incoming form first.", true);
    await showWorkflow(inbox.value, true);
  }

  async function loadSentWorkflow() {
    if (!outbox.value) return showMessage("Choose a sent or checked form first.", true);
    await showWorkflow(outbox.value, true);
  }

  async function refreshActiveWorkflow() {
    if (!activeWorkflow || workflowRefreshPending) return;
    workflowRefreshPending = true;
    try {
      await showWorkflow(activeWorkflow.id);
    } finally {
      workflowRefreshPending = false;
    }
  }

  async function sendForm() {
    if (!recipient.value) return showMessage("Select a Director to receive this form.", true);
    const recipientName = recipient.selectedOptions[0].textContent;
    const payload = bridge.getState();
    const result = await request("form_workflow_api", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({ action: "send", formType: bridge.formType, recipientId: Number(recipient.value), payload })
    });
    recipient.value = "";
    activeWorkflow = null;
    await showWorkflow(result.workflowId, true);
    await refreshInbox();
    await refreshOutbox();
    showMessage(`Form sent to ${recipientName} (request #${result.workflowId}).`);
  }

  async function forwardForm() {
    if (!activeWorkflow || !forwardTo.value) return showMessage("Select an approver for this form.", true);
    const workflowId = activeWorkflow.id;
    const recipientName = forwardTo.selectedOptions[0].textContent;
    await request("form_workflow_api", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({
        action: "forward",
        workflowId: activeWorkflow.id,
        recipientId: Number(forwardTo.value)
      })
    });
    activeWorkflow = null;
    review.hidden = true;
    forwardTo.value = "";
    await showWorkflow(workflowId, true);
    await refreshInbox();
    await refreshOutbox();
    showMessage(`Digitally signed and checked. Sent for approval to ${recipientName}.`);
  }

  async function approveForm() {
    if (!activeWorkflow) return;
    const workflowId = activeWorkflow.id;
    await request("form_workflow_api", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({ action: "approve", workflowId })
    });
    activeWorkflow = null;
    review.hidden = true;
    await showWorkflow(workflowId, true);
    showMessage("Digitally signed and approved.");
    await refreshInbox();
    await refreshOutbox();
  }

  controls.querySelector(".workflow-load").addEventListener("click", () => loadWorkflow().catch(error => showMessage(error.message, true)));
  controls.querySelector(".workflow-open-sent").addEventListener("click", () => loadSentWorkflow().catch(error => showMessage(error.message, true)));
  controls.querySelector(".workflow-send").addEventListener("click", () => sendForm().catch(error => showMessage(error.message, true)));
  controls.querySelector(".workflow-forward").addEventListener("click", () => forwardForm().catch(error => showMessage(error.message, true)));
  controls.querySelector(".workflow-approve").addEventListener("click", () => approveForm().catch(error => showMessage(error.message, true)));
  if (pdfDownload) {
    pdfDownload.addEventListener("click", event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      downloadApprovedPdf();
    }, true);
  }

  request("form_workflow_api?action=directors").then(async result => {
    csrf = result.csrf;
    directors = result.directors;
    fillDirectors(recipient, directors, directors.length ? "Select a Director" : "No other active Directors");
    fillDirectors(forwardTo, directors, directors.length ? "Select an approver" : "No other active Directors");
    controls.querySelector(".workflow-send").disabled = directors.length === 0;
    await refreshInbox();
    await refreshOutbox();
    const requestedWorkflow = new URLSearchParams(location.search).get("workflow");
    if (requestedWorkflow) {
      inbox.value = requestedWorkflow;
      await showWorkflow(requestedWorkflow);
    }
    controls.hidden = false;
    setInterval(() => {
      refreshActiveWorkflow().catch(error => showMessage(error.message, true));
    }, 5000);
    setInterval(() => {
      refreshInbox().catch(error => showMessage(error.message, true));
      refreshOutbox().catch(error => showMessage(error.message, true));
    }, 15000);
  }).catch(error => {
    controls.hidden = true;
    if (error.message.includes("Directors only")) return;
    showMessage(error.message, true);
  });
})();