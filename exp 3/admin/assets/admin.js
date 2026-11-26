(function () {
  'use strict';

  const API = '/api/admin';
  const pageType = document.body.dataset.adminPage;

  async function request(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) }
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401 && pageType === 'dashboard') {
      window.location.assign('/admin/login');
      throw new Error('Admin session expired.');
    }
    if (!response.ok || result.success === false) throw new Error(result.message || `Request failed (${response.status}).`);
    return result;
  }

  function showDialog(dialogId) {
    const dialog = document.getElementById(dialogId);
    if (dialog && !dialog.open) dialog.showModal();
  }

  function closeDialog(dialogId) {
    const dialog = document.getElementById(dialogId);
    if (dialog && dialog.open) dialog.close();
  }

  document.querySelectorAll('[data-close-dialog]').forEach(button => {
    button.addEventListener('click', () => closeDialog(button.dataset.closeDialog));
  });

  if (pageType === 'login') initializeLogin();
  if (pageType === 'dashboard') initializeDashboard();

  async function initializeLogin() {
    const form = document.getElementById('admin-login-form');
    const message = document.getElementById('login-error');
    const input = document.getElementById('customer-number');
    const passwordInput = document.getElementById('admin-password');
    const togglePasswordBtn = document.getElementById('toggle-password');

    if (input) {
      input.addEventListener('input', () => {
        input.value = input.value.replace(/\D/g, '').slice(0, 10);
      });
    }

    if (togglePasswordBtn && passwordInput) {
      togglePasswordBtn.addEventListener('click', () => {
        const isPassword = passwordInput.type === 'password';
        passwordInput.type = isPassword ? 'text' : 'password';
        togglePasswordBtn.textContent = isPassword ? '🙈' : '👁️';
      });
    }


    try {
      const session = await fetch(`${API}/session`, { credentials: 'same-origin' });
      if (session.ok) {
        window.location.replace('/admin/dashboard');
        return;
      }
    } catch (error) {
      message.textContent = 'Unable to reach the administration server.';
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      message.textContent = '';

      const rawValue = (input ? input.value : '').trim();
      if (!/^\d+$/.test(rawValue)) {
        message.textContent = 'Please enter an authorized admin customer number (e.g. 1001 or 1005).';
        if (input) input.focus();
        return;
      }

      const passwordValue = (passwordInput ? passwordInput.value : '').trim();
      if (!passwordValue) {
        message.textContent = 'Please enter the admin password.';
        if (passwordInput) passwordInput.focus();
        return;
      }

      const normalizedCustomerId = `CUST-${rawValue}`;
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      button.textContent = 'Signing in…';

    try {
        await request(`${API}/login`, {
          method: 'POST',
          body: JSON.stringify({
            customerId: normalizedCustomerId,
            password: passwordValue
          })
        });
        if (input) input.value = '';
        if (passwordInput) passwordInput.value = '';
        window.location.assign('/admin/dashboard');
      } catch (error) {
        message.textContent = error.message;
        if (passwordInput) {
          passwordInput.value = '';
          passwordInput.focus();
        }
      } finally {
        button.disabled = false;
        button.textContent = 'Sign In to Admin';
      }
    });
  }

  async function initializeDashboard() {
    const elements = {
      list: document.getElementById('record-list'),
      count: document.getElementById('record-count'),
      search: document.getElementById('record-search'),
      title: document.getElementById('selected-title'),
      updated: document.getElementById('selected-updated'),
      summaryName: document.getElementById('summary-name'),
      dimensions: document.getElementById('summary-dimensions'),
      capacity: document.getElementById('summary-capacity'),
      door: document.getElementById('summary-door'),
      editor: document.getElementById('json-editor'),
      gutter: document.getElementById('editor-gutter'),
      frame: document.getElementById('editor-frame'),
      editorStatus: document.getElementById('editor-status'),
      find: document.getElementById('editor-find'),
      save: document.getElementById('save-button'),
      cancel: document.getElementById('cancel-button'),
      syncPanel: document.getElementById('sync-panel'),
      syncSteps: document.getElementById('sync-steps'),
      syncIndicator: document.getElementById('sync-indicator'),
      syncRecord: document.getElementById('sync-record-label'),
      syncResult: document.getElementById('sync-result')
    };
    const designFields = ['roomWidth', 'roomHeight', 'roomDepth', 'cupboards', 'shelves', 'doorStyle', 'doorsOpen'];
    let records = [];
    let selectedId = null;
    let selectedRecord = null;
    let editMode = null;
    let validatedEditorValue = null;
    let history = [''];
    let historyIndex = 0;

    function setStatus(message, state = '') {
      elements.editorStatus.textContent = message;
      elements.editorStatus.dataset.state = state;
    }

    function updateGutter() {
      const lineCount = elements.editor.value.split('\n').length;
      elements.gutter.textContent = Array.from({ length: lineCount }, (_, index) => index + 1).join('\n');
      document.getElementById('format-button').disabled = !editMode;
      document.getElementById('undo-button').disabled = !editMode || historyIndex <= 0;
      document.getElementById('redo-button').disabled = !editMode || historyIndex >= history.length - 1;
    }

    function setEditorValue(value, resetHistory = false) {
      if (!resetHistory && elements.editor.value !== value) validatedEditorValue = null;
      elements.editor.value = value;
      elements.editor.disabled = !selectedId;
      elements.editor.readOnly = !editMode;
      elements.save.disabled = !editMode;
      if (resetHistory) {
        history = [value];
        historyIndex = 0;
      } else if (history[historyIndex] !== value) {
        history = history.slice(0, historyIndex + 1);
        history.push(value);
        if (history.length > 100) history.shift();
        historyIndex = history.length - 1;
      }
      updateGutter();
    }

    function recordTimestamp(record) {
      const value = record.updatedAt || record.createdAt;
      if (!value) return 'No update timestamp';
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? String(value) : `Updated ${date.toLocaleString()}`;
    }

    function makeRecordCard(record) {
      const card = document.createElement('article');
      card.className = 'record-card';
      card.dataset.customerId = record.customerId;
      card.setAttribute('aria-current', record.customerId === selectedId ? 'true' : 'false');
      if (record.customerId === selectedId) card.classList.add('selected');

      const top = document.createElement('div');
      top.className = 'record-card-top';
      const id = document.createElement('span');
      id.className = 'record-id';
      id.textContent = record.customerId;
      const date = document.createElement('span');
      date.className = 'record-date';
      const time = record.updatedAt || record.createdAt;
      date.textContent = time ? new Date(time).toLocaleDateString() : 'No date';
      top.append(id, date);

      const name = document.createElement('div');
      name.className = 'record-name';
      name.textContent = record.name || 'Unnamed customer';
      const meta = document.createElement('div');
      meta.className = 'record-meta';
      meta.textContent = `${record.roomWidth || '-'} × ${record.roomHeight || '-'} × ${record.roomDepth || '-'} mm · ${record.cupboards || '-'} cupboards · ${record.shelves || '-'} shelves`;
      const bottom = document.createElement('div');
      bottom.className = 'record-card-bottom';
      const door = document.createElement('span');
      door.className = 'record-door';
      door.textContent = `${record.doorStyle || 'Unknown'} doors`;
      const actionsMini = document.createElement('div');
      actionsMini.style.display = 'flex';
      actionsMini.style.gap = '4px';
      actionsMini.style.alignItems = 'center';

      const designerBtn = document.createElement('button');
      designerBtn.className = 'record-designer-btn';
      designerBtn.type = 'button';
      designerBtn.textContent = '🎨 DESIGN';
      designerBtn.title = 'Open and edit in visual customer designer';
      designerBtn.addEventListener('click', event => {
        event.stopPropagation();
        window.location.assign(`/designer?adminEdit=${encodeURIComponent(record.customerId)}`);
      });

      const alter = document.createElement('button');
      alter.className = 'record-alter';
      alter.type = 'button';
      alter.textContent = 'ALTER';
      alter.addEventListener('click', async event => {
        event.stopPropagation();

    try {
          await beginEdit('alter', record.customerId);
          elements.editor.focus();
          elements.editor.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (error) {
          setStatus(error.message, 'error');
        }
      });
      actionsMini.append(designerBtn, alter);
      bottom.append(door, actionsMini);
      card.append(top, name, meta, bottom);
      card.addEventListener('click', () => loadRecord(record.customerId));
      return card;
    }

    function renderRecords() {
      const query = elements.search.value.trim().toLowerCase();
      const filtered = records.filter(record => {
        const fields = [record.customerId, record.name, record.email, record.phone, record.doorStyle];
        return fields.some(value => String(value || '').toLowerCase().includes(query));
      });
      elements.count.textContent = String(records.length);
      elements.list.replaceChildren();
      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-list';
        empty.textContent = records.length ? 'No records match this search.' : 'No customer records found.';
        elements.list.append(empty);
        return;
      }
      filtered.forEach(record => elements.list.append(makeRecordCard(record)));
    }

    function showRecord(record) {
      selectedRecord = record;
      selectedId = record.customerId;
      editMode = null;
      validatedEditorValue = null;
      document.getElementById('workspace-eyebrow').textContent = 'SELECTED RECORD';
      elements.title.textContent = record.customerId;
      elements.updated.textContent = recordTimestamp(record);
      elements.summaryName.textContent = record.name || '-';
      elements.dimensions.textContent = `${record.roomWidth || '-'} × ${record.roomHeight || '-'} × ${record.roomDepth || '-'} mm`;
      elements.capacity.textContent = `${record.cupboards || '-'} / ${record.shelves || '-'}`;
      elements.door.textContent = record.doorStyle || '-';
      elements.save.disabled = true;
      elements.cancel.hidden = true;
      ['open-designer-button', 'view-button', 'update-button', 'alter-button', 'delete-button', 'load-json-button', 'sync-button'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = false;
      });
      document.getElementById('validate-button').disabled = true;
      setEditorValue(JSON.stringify(record, null, 2), true);
      setStatus('Record loaded in view mode.');
      renderRecords();
    }

    async function beginEdit(mode, customerId = selectedId) {
      if (!customerId) return;
      await loadRecord(customerId);
      editMode = mode;
      validatedEditorValue = null;
      document.getElementById('workspace-eyebrow').textContent = `EDITING ${selectedId}`;
      elements.editor.readOnly = false;
      elements.save.disabled = false;
      elements.cancel.hidden = false;
      ['open-designer-button', 'view-button', 'update-button', 'alter-button', 'delete-button', 'load-json-button', 'sync-button'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = true;
      });
      document.getElementById('validate-button').disabled = false;
      updateGutter();
      setStatus(mode === 'alter' ? 'Edit cupboard configuration and click "Save Changes".' : 'Edit customer record and click "Save Changes".');
      elements.editor.scrollIntoView({ behavior: 'smooth', block: 'center' });
      elements.editor.focus();
    }

    function cancelEdit() {
      if (!selectedRecord) return;
      showRecord(selectedRecord);
      setStatus('Unsaved changes discarded.');
    }

    async function loadRecord(customerId) {
      const result = await request(`${API}/records/${encodeURIComponent(customerId)}`);
      showRecord(result.data);
    }

    async function loadRecords(preferredId = selectedId) {
      const result = await request(`${API}/records`);
      records = result.data;
      renderRecords();
      const nextRecord = records.find(record => record.customerId === preferredId);
      if (nextRecord) showRecord(nextRecord);
      else if (selectedId) clearSelection();
    }

    function clearSelection() {
      selectedId = null;
      selectedRecord = null;
      elements.title.textContent = 'Choose a record';
      elements.updated.textContent = '';
      elements.summaryName.textContent = '-';
      elements.dimensions.textContent = '-';
      elements.capacity.textContent = '-';
      elements.door.textContent = '-';
      elements.editor.disabled = true;
      elements.editor.readOnly = true;
      elements.save.disabled = true;
      elements.cancel.hidden = true;
      editMode = null;
      validatedEditorValue = null;
      document.getElementById('workspace-eyebrow').textContent = 'SELECTED RECORD';
      setEditorValue('', true);
      ['open-designer-button', 'view-button', 'update-button', 'alter-button', 'delete-button', 'load-json-button', 'sync-button'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = true;
      });
      document.getElementById('validate-button').disabled = true;
      setStatus('Load a record to begin.');
      renderRecords();
    }

    function parseEditor() {
      let record;

    try {
        record = JSON.parse(elements.editor.value);
      } catch (error) {
        const invalidJson = new Error(`Invalid JSON syntax: ${error.message}`);
        setStatus(invalidJson.message, 'error');
        throw invalidJson;
      }
      if (!record || typeof record !== 'object' || Array.isArray(record)) {
        const error = new Error('Record JSON must be an object.');
        setStatus(error.message, 'error');
        throw error;
      }
      if (!selectedId || record.customerId !== selectedId) {
        const error = new Error('Customer ID must match the selected record and cannot be changed.');
        setStatus(error.message, 'error');
        throw error;
      }
      return record;
    }

    async function validateEditor() {
      if (!editMode) throw new Error('Choose Update or Alter to edit this record.');
      const record = parseEditor();
      const result = await request(`${API}/records/validate`, {
        method: 'POST',
        body: JSON.stringify(record)
      });
      validatedEditorValue = elements.editor.value;
      elements.save.disabled = false;
      setStatus('JSON syntax and customer/design data are valid.', 'success');
      return result.data;
    }

    async function saveRecord() {
      if (!editMode || !selectedId) return;
      elements.save.disabled = true;
      elements.save.textContent = 'Saving…';

    try {
        const record = await validateEditor();
        let result;
        if (editMode === 'alter') {
          const design = Object.fromEntries(designFields
            .filter(field => record[field] !== undefined)
            .map(field => [field, record[field]]));
          result = await request(`${API}/records/${encodeURIComponent(selectedId)}/alter`, {
            method: 'PATCH',
            body: JSON.stringify({ design })
          });
        } else {
          result = await request(`${API}/records/${encodeURIComponent(selectedId)}`, {
            method: 'PUT',
            body: JSON.stringify(record)
          });
        }
        showRecord(result.data);
        await loadRecords(selectedId);
        setStatus('Record updated successfully.', 'success');
      } catch (error) {
        elements.save.disabled = !editMode;
        setStatus(error.message, 'error');
        throw error;
      } finally {
        elements.save.textContent = 'Save Changes';
      }
    }

    function applyAlterResult(record) {
      showRecord(record);
      loadRecords(selectedId).then(() => setStatus('Cupboard configuration altered. Customer information was preserved.', 'success'))
        .catch(error => setStatus(error.message, 'error'));
    }

    async function createRecord(event) {
      event.preventDefault();
      const form = event.currentTarget;
      const message = document.getElementById('create-error');
      message.textContent = '';
      const values = new FormData(form);
      const iso = String(values.get('country'));
      const country = window.PhoneValidation && window.PhoneValidation.getCountryByIso(iso);
      if (!country) {
        message.textContent = 'Select a valid country.';
        return;
      }
      const record = {
        name: String(values.get('name')).trim(),
        email: String(values.get('email')).trim(),
        country: iso,
        countryCode: country.callingCode,
        phone: String(values.get('phone')).replace(/\D/g, ''),
        roomWidth: Number(values.get('roomWidth')),
        roomHeight: Number(values.get('roomHeight')),
        roomDepth: Number(values.get('roomDepth')),
        cupboards: Number(values.get('cupboards')),
        shelves: Number(values.get('shelves')),
        doorStyle: String(values.get('doorStyle')),
        doorsOpen: {}
      };
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;

    try {
        const result = await request(`${API}/records`, { method: 'POST', body: JSON.stringify(record) });
        closeDialog('create-dialog');
        form.reset();
        form.elements.roomWidth.value = '900';
        form.elements.roomHeight.value = '350';
        form.elements.roomDepth.value = '200';
        form.elements.cupboards.value = '1';
        form.elements.shelves.value = '1';
        form.elements.doorStyle.value = 'solid';
        await loadRecords(result.data.customerId);
        setStatus(`Created ${result.data.customerId}.`, 'success');
      } catch (error) {
        message.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    }

    async function deleteRecord() {
      const deletedId = selectedId;
      if (!deletedId || !window.confirm(`Are you sure you want to delete ${deletedId}?`)) return;

    try {
        await request(`${API}/records/${encodeURIComponent(deletedId)}`, { method: 'DELETE' });
        clearSelection();
        await loadRecords(null);
        setStatus('Selected record deleted.', 'success');
      } catch (error) {
        setStatus(error.message, 'error');
      }
    }

    async function showView() {
      if (!selectedId) return;

    try {
        const result = await request(`${API}/records/${encodeURIComponent(selectedId)}`);
        document.getElementById('view-title').textContent = result.data.customerId;
        document.getElementById('view-json').textContent = JSON.stringify(result.data, null, 2);
        showDialog('view-dialog');
      } catch (error) {
        setStatus(error.message, 'error');
      }
    }

    async function loadJSON() {
      if (!selectedId) return;

    try {
        const result = await request(`${API}/records/${encodeURIComponent(selectedId)}`);
        showRecord(result.data);
        setStatus('Latest JSON loaded from library-customers.json.', 'success');
      } catch (error) {
        setStatus(error.message, 'error');
      }
    }

    function formatJSON() {

    try {
        setEditorValue(JSON.stringify(JSON.parse(elements.editor.value), null, 2));
        setStatus('JSON formatted.', 'success');
      } catch (error) {
        setStatus(`Invalid JSON: ${error.message}`, 'error');
      }
    }

    function stepHistory(direction) {
      const next = historyIndex + direction;
      if (next < 0 || next >= history.length) return;
      historyIndex = next;
      elements.editor.value = history[historyIndex];
      validatedEditorValue = null;
      elements.save.disabled = !editMode;
      updateGutter();
      setStatus(direction < 0 ? 'Edit undone.' : 'Edit redone.');
    }

    function findInEditor() {
      const term = elements.find.value;
      if (!term) return setStatus('Enter text to find.', 'error');
      const from = elements.editor.selectionEnd;
      let index = elements.editor.value.toLowerCase().indexOf(term.toLowerCase(), from);
      if (index < 0) index = elements.editor.value.toLowerCase().indexOf(term.toLowerCase());
      if (index < 0) return setStatus('No matching text found.', 'error');
      elements.editor.focus();
      elements.editor.setSelectionRange(index, index + term.length);
      setStatus('Match selected.', 'success');
    }

    async function copyJSON() {

    try {
        await navigator.clipboard.writeText(elements.editor.value);
        setStatus('JSON copied to clipboard.', 'success');
      } catch (error) {
        setStatus('Clipboard access is unavailable in this browser context.', 'error');
      }
    }

    const syncSteps = [
      ['authenticate', 'Authenticating Admin'],
      ['customer', 'Authenticating Customer ID'],
      ['fetch', 'Fetching Customer + Design Data'],
      ['load-json', 'Loading JSON'],
      ['validate', 'Validating JSON'],
      ['load-config', 'Loading Cupboard Configuration'],
      ['process', 'Processing Design'],
      ['complete', 'Synchronization Completed']
    ];

    function initializeSyncSteps() {
      elements.syncSteps.replaceChildren();
      const elementsByKey = new Map();
      syncSteps.forEach(([key, label]) => {
        const item = document.createElement('li');
        item.textContent = label;
        item.dataset.state = 'pending';
        item.dataset.step = key;
        elements.syncSteps.append(item);
        elementsByKey.set(key, item);
      });
      return elementsByKey;
    }

    async function syncRecord() {
      if (!selectedId) return;
      const customerId = selectedId;
      elements.syncPanel.hidden = false;
      elements.syncRecord.textContent = `Opening Cupboard Configuration · Customer Record: ${customerId}`;
      elements.syncIndicator.textContent = 'RUNNING';
      elements.syncIndicator.dataset.state = 'running';
      elements.syncResult.hidden = true;
      elements.syncResult.textContent = '';
      const stepElements = initializeSyncSteps();
      setStatus(`Synchronizing ${customerId} from the backend.`, '');


    try {
        const response = await fetch(`${API}/records/${encodeURIComponent(customerId)}/sync`, {
          method: 'POST',
          credentials: 'same-origin'
        });
        if (response.status === 401) {
          window.location.assign('/admin/login');
          return;
        }
        if (!response.ok || !response.body) throw new Error(`Sync request failed (${response.status}).`);

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let pending = '';
        let syncSucceeded = false;
        let syncFailed = false;
        const consumeLine = line => {
          if (!line.trim()) return;
          const event = JSON.parse(line);
          const item = stepElements.get(event.step);
          if (item) {
            item.dataset.state = event.failed ? 'failed' : 'complete';
            if (event.failed) item.textContent = `${syncSteps.find(step => step[0] === event.step)[1]} · ${event.message}`;
          }
          if (event.failed) {
            syncFailed = true;
            elements.syncIndicator.textContent = 'FAILED';
            elements.syncIndicator.dataset.state = 'failed';
            setStatus(event.message, 'error');
          } else if (event.step === 'complete' && event.completed) {
            syncSucceeded = true;
            elements.syncIndicator.textContent = 'COMPLETE';
            elements.syncIndicator.dataset.state = 'complete';
            elements.syncResult.textContent = JSON.stringify({ configuration: event.configuration, design: event.design }, null, 2);
            elements.syncResult.hidden = false;
            setStatus('Workspace synchronization completed by the backend.', 'success');
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          pending += decoder.decode(value || new Uint8Array(), { stream: !done });
          const lines = pending.split('\n');
          pending = lines.pop();
          lines.forEach(consumeLine);
          if (done) break;
        }
        if (pending.trim()) consumeLine(pending);
        if (!syncSucceeded && !syncFailed) throw new Error('Sync ended before the backend confirmed completion.');
      } catch (error) {
        elements.syncIndicator.textContent = 'FAILED';
        elements.syncIndicator.dataset.state = 'failed';
        const running = elements.syncSteps.querySelector('[data-state="pending"]');
        if (running) {
          running.dataset.state = 'failed';
          running.textContent += ` · ${error.message}`;
        }
        setStatus(error.message, 'error');
      }
    }

    function initializeCountryOptions() {
      const select = document.getElementById('create-country');
      if (!window.PhoneValidation) {
        document.getElementById('create-error').textContent = 'Country phone validation data is unavailable.';
        return;
      }
      select.replaceChildren(...window.PhoneValidation.COUNTRIES.map(country => {
        const option = document.createElement('option');
        option.value = country.iso;
        option.textContent = `${country.flag} ${country.name} (${country.callingCode})`;
        if (country.iso === 'US') option.selected = true;
        return option;
      }));
    }

    document.getElementById('admin-username-label').textContent = 'Administrator';
    document.getElementById('record-search').addEventListener('input', renderRecords);
    document.getElementById('create-button').addEventListener('click', () => {
      document.getElementById('create-error').textContent = '';
      showDialog('create-dialog');
    });
    document.getElementById('create-form').addEventListener('submit', createRecord);
    document.getElementById('logout-button').addEventListener('click', async () => {

    try {
        await request(`${API}/logout`, { method: 'POST' });
      } finally {
        window.location.assign('/designer');
      }
    });
    document.getElementById('open-designer-button').addEventListener('click', () => {
      if (selectedId) {
        window.location.assign(`/designer?adminEdit=${encodeURIComponent(selectedId)}`);
      }
    });
    document.getElementById('load-json-button').addEventListener('click', loadJSON);
    document.getElementById('save-button').addEventListener('click', () => saveRecord().catch(error => setStatus(error.message, 'error')));
    document.getElementById('update-button').addEventListener('click', () => beginEdit('update').catch(error => setStatus(error.message, 'error')));
    document.getElementById('alter-button').addEventListener('click', () => beginEdit('alter').catch(error => setStatus(error.message, 'error')));
    elements.cancel.addEventListener('click', cancelEdit);
    document.getElementById('delete-button').addEventListener('click', deleteRecord);
    document.getElementById('view-button').addEventListener('click', showView);
    document.getElementById('sync-button').addEventListener('click', syncRecord);
    document.getElementById('format-button').addEventListener('click', formatJSON);
    document.getElementById('undo-button').addEventListener('click', () => stepHistory(-1));
    document.getElementById('redo-button').addEventListener('click', () => stepHistory(1));
    document.getElementById('find-button').addEventListener('click', findInEditor);
    document.getElementById('editor-find').addEventListener('keydown', event => { if (event.key === 'Enter') findInEditor(); });
    document.getElementById('copy-button').addEventListener('click', copyJSON);
    document.getElementById('expand-button').addEventListener('click', event => {
      const collapsed = elements.frame.classList.toggle('collapsed');
      event.currentTarget.textContent = collapsed ? 'Expand' : 'Collapse';
      event.currentTarget.setAttribute('aria-expanded', String(!collapsed));
    });
    document.getElementById('validate-button').addEventListener('click', () => validateEditor().catch(error => setStatus(error.message, 'error')));
    elements.editor.addEventListener('input', () => {
      validatedEditorValue = null;
      setEditorValue(elements.editor.value);
      elements.save.disabled = !editMode;

    try {
        JSON.parse(elements.editor.value);
        setStatus('Unsaved JSON changes — click "Save Changes" when ready.', '');
      } catch (err) {
        setStatus(`⚠️ JSON syntax error: ${err.message}`, 'error');
      }
    });
    elements.editor.addEventListener('scroll', () => { elements.gutter.scrollTop = elements.editor.scrollTop; });
    elements.editor.addEventListener('keydown', event => {
      if (event.key === 'Tab') {
        event.preventDefault();
        const start = elements.editor.selectionStart;
        const end = elements.editor.selectionEnd;
        elements.editor.setRangeText('  ', start, end, 'end');
        elements.editor.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });

    initializeCountryOptions();
    ['create-dialog', 'view-dialog', 'password-dialog', 'admin-mgmt-dialog'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('click', event => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        });
      }
    });

    const changePasswordBtn = document.getElementById('change-password-button');
    const passwordForm = document.getElementById('password-form');
    const passwordMsg = document.getElementById('password-message');
    const savePasswordBtn = document.getElementById('save-password-button');

    if (changePasswordBtn) {
      changePasswordBtn.addEventListener('click', () => {
        if (passwordForm) passwordForm.reset();
        if (passwordMsg) {
          passwordMsg.textContent = '';
          passwordMsg.className = 'dialog-message';
        }
        showDialog('password-dialog');
      });
    }

    document.querySelectorAll('[data-toggle-for]').forEach(toggleBtn => {
      toggleBtn.addEventListener('click', () => {
        const targetId = toggleBtn.dataset.toggleFor;
        const targetInput = document.getElementById(targetId);
        if (targetInput) {
          const isPass = targetInput.type === 'password';
          targetInput.type = isPass ? 'text' : 'password';
          toggleBtn.textContent = isPass ? '🙈' : '👁️';
        }
      });
    });

    if (passwordForm) {
      passwordForm.addEventListener('submit', async event => {
        event.preventDefault();
        const currentPassword = (document.getElementById('current-password')?.value || '').trim();
        const newPassword = (document.getElementById('new-password')?.value || '').trim();
        const confirmPassword = (document.getElementById('confirm-password')?.value || '').trim();

        if (!currentPassword) {
          if (passwordMsg) {
            passwordMsg.textContent = 'Please enter your current password.';
            passwordMsg.className = 'dialog-message';
          }
          return;
        }

        if (newPassword.length < 4) {
          if (passwordMsg) {
            passwordMsg.textContent = 'New password must be at least 4 characters.';
            passwordMsg.className = 'dialog-message';
          }
          return;
        }

        if (newPassword !== confirmPassword) {
          if (passwordMsg) {
            passwordMsg.textContent = 'New password and confirmation do not match.';
            passwordMsg.className = 'dialog-message';
          }
          return;
        }


    try {
          if (savePasswordBtn) savePasswordBtn.disabled = true;
          if (passwordMsg) {
            passwordMsg.textContent = 'Updating password...';
            passwordMsg.className = 'dialog-message';
          }

          const response = await request(`${API}/change-password`, {
            method: 'POST',
            body: JSON.stringify({ currentPassword, newPassword, confirmPassword })
          });

          if (passwordMsg) {
            passwordMsg.textContent = response.message || 'Password changed successfully!';
            passwordMsg.className = 'dialog-message success';
          }

          setTimeout(() => {
            closeDialog('password-dialog');
            if (passwordForm) passwordForm.reset();
            if (passwordMsg) {
              passwordMsg.textContent = '';
              passwordMsg.className = 'dialog-message';
            }
          }, 1500);
        } catch (err) {
          if (passwordMsg) {
            passwordMsg.textContent = err.message || 'Failed to update password.';
            passwordMsg.className = 'dialog-message';
          }
        } finally {
          if (savePasswordBtn) savePasswordBtn.disabled = false;
        }
      });
    }

    // --- Admin Management ---
    const adminMgmtBtn = document.getElementById('admin-mgmt-button');
    const adminsTableBody = document.getElementById('admins-table-body');
    const adminMgmtStatus = document.getElementById('admin-mgmt-status');
    const btnShowAppoint = document.getElementById('btn-show-appoint');
    const appointCard = document.getElementById('appoint-admin-card');
    const appointForm = document.getElementById('appoint-admin-form');
    const appointCustomerSelect = document.getElementById('appoint-customer-select');
    const appointUsername = document.getElementById('appoint-username');
    const appointPassword = document.getElementById('appoint-password');
    const appointMsg = document.getElementById('appoint-message');
    const btnCloseAppoint = document.getElementById('btn-close-appoint');
    const btnCancelAppoint = document.getElementById('btn-cancel-appoint');

    function escapeHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    async function loadAdmins() {
      if (!adminsTableBody) return;
      adminsTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 1.5rem; color: var(--color-text-secondary);">Loading administrators…</td></tr>';
      if (adminMgmtStatus) {
        adminMgmtStatus.textContent = '';
        adminMgmtStatus.className = 'dialog-message';
      }


    try {
        const res = await request(`${API}/admins`);
        const admins = res.data || [];

        if (admins.length === 0) {
          adminsTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 1.5rem; color: var(--color-text-secondary);">No administrator accounts found.</td></tr>';
          return;
        }

        adminsTableBody.innerHTML = admins.map(adm => `
          <tr data-admin-id="${adm.adminId}">
            <td><code style="font-weight:700; color:var(--color-primary);">${adm.adminId}</code></td>
            <td><strong>${escapeHtml(adm.username)}</strong></td>
            <td>${adm.customerId ? `<code>${adm.customerId}</code>` : '<span style="color:var(--color-text-muted);">—</span>'}</td>
            <td>
              <span class="status-badge ${adm.active ? 'status-active' : 'status-disabled'}">
                ${adm.active ? 'Active' : 'Disabled'}
              </span>
            </td>
            <td style="text-align: right; white-space: nowrap;">
              <button class="button button-compact button-quiet" type="button" data-action="toggle" data-admin-id="${adm.adminId}" data-active="${adm.active ? 'true' : 'false'}">
                ${adm.active ? 'Disable' : 'Enable'}
              </button>
              <button class="button button-compact button-danger" type="button" data-action="remove" data-admin-id="${adm.adminId}" data-username="${escapeHtml(adm.username)}">
                Remove
              </button>
            </td>
          </tr>
        `).join('');

        adminsTableBody.querySelectorAll('button[data-action="toggle"]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const adminId = btn.dataset.adminId;
            const currentActive = btn.dataset.active === 'true';
            btn.disabled = true;

    try {
              await request(`${API}/admins/${encodeURIComponent(adminId)}`, {
                method: 'PATCH',
                body: JSON.stringify({ active: !currentActive })
              });
              await loadAdmins();
            } catch (err) {
              if (adminMgmtStatus) {
                adminMgmtStatus.textContent = err.message || 'Failed to update admin status.';
                adminMgmtStatus.className = 'dialog-message';
              }
              btn.disabled = false;
            }
          });
        });

        adminsTableBody.querySelectorAll('button[data-action="remove"]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const adminId = btn.dataset.adminId;
            const uname = btn.dataset.username;
            if (!window.confirm(`Are you sure you want to remove admin access for ${uname} (${adminId})?\n\nNote: The customer record will NOT be deleted.`)) {
              return;
            }
            btn.disabled = true;

    try {
              await request(`${API}/admins/${encodeURIComponent(adminId)}`, {
                method: 'DELETE'
              });
              await loadAdmins();
            } catch (err) {
              if (adminMgmtStatus) {
                adminMgmtStatus.textContent = err.message || 'Failed to remove admin.';
                adminMgmtStatus.className = 'dialog-message';
              }
              btn.disabled = false;
            }
          });
        });
      } catch (err) {
        adminsTableBody.innerHTML = `<tr><td colspan="5" style="text-align:center; color: var(--color-danger); padding: 1.5rem;">${escapeHtml(err.message || 'Failed to load admins.')}</td></tr>`;
      }
    }

    function populateCustomerSelect() {
      if (!appointCustomerSelect) return;
      appointCustomerSelect.innerHTML = '<option value="">-- Choose a customer --</option>';
      (records || []).forEach(rec => {
        const opt = document.createElement('option');
        opt.value = rec.customerId;
        const namePart = [rec.firstName, rec.lastName].filter(Boolean).join(' ') || rec.company || '';
        opt.textContent = `${rec.customerId}${namePart ? ` — ${namePart}` : ''}`;
        appointCustomerSelect.appendChild(opt);
      });
    }

    if (adminMgmtBtn) {
      adminMgmtBtn.addEventListener('click', () => {
        if (appointCard) appointCard.style.display = 'none';
        showDialog('admin-mgmt-dialog');
        loadAdmins();
      });
    }

    if (btnShowAppoint) {
      btnShowAppoint.addEventListener('click', () => {
        populateCustomerSelect();
        if (appointForm) appointForm.reset();
        if (appointMsg) {
          appointMsg.textContent = '';
          appointMsg.className = 'dialog-message';
        }
        if (appointCard) appointCard.style.display = 'block';
      });
    }

    function hideAppointCard() {
      if (appointCard) appointCard.style.display = 'none';
      if (appointForm) appointForm.reset();
      if (appointMsg) {
        appointMsg.textContent = '';
        appointMsg.className = 'dialog-message';
      }
    }

    if (btnCloseAppoint) btnCloseAppoint.addEventListener('click', hideAppointCard);
    if (btnCancelAppoint) btnCancelAppoint.addEventListener('click', hideAppointCard);

    if (appointCustomerSelect) {
      appointCustomerSelect.addEventListener('change', () => {
        const val = appointCustomerSelect.value;
        if (val && appointUsername && !appointUsername.value) {
          const num = val.replace(/[^0-9]/g, '');
          appointUsername.value = num ? `admin${num}` : val.toLowerCase();
        }
      });
    }

    if (appointForm) {
      appointForm.addEventListener('submit', async event => {
        event.preventDefault();
        const customerId = (appointCustomerSelect?.value || '').trim();
        const username = (appointUsername?.value || '').trim();
        const password = (appointPassword?.value || '').trim();

        if (!customerId) {
          if (appointMsg) {
            appointMsg.textContent = 'Please select a customer to appoint.';
            appointMsg.className = 'dialog-message';
          }
          return;
        }

        if (username.length < 3) {
          if (appointMsg) {
            appointMsg.textContent = 'Username must be at least 3 characters.';
            appointMsg.className = 'dialog-message';
          }
          return;
        }

        if (password.length < 4) {
          if (appointMsg) {
            appointMsg.textContent = 'Password must be at least 4 characters.';
            appointMsg.className = 'dialog-message';
          }
          return;
        }

        const submitBtn = appointForm.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;
        if (appointMsg) {
          appointMsg.textContent = 'Appointing administrator…';
          appointMsg.className = 'dialog-message';
        }


    try {
          const res = await request(`${API}/admins`, {
            method: 'POST',
            body: JSON.stringify({ customerId, username, password })
          });

          if (appointMsg) {
            appointMsg.textContent = res.message || 'Customer appointed as administrator!';
            appointMsg.className = 'dialog-message success';
          }

          await loadAdmins();
          setTimeout(() => {
            hideAppointCard();
          }, 1200);
        } catch (err) {
          if (appointMsg) {
            appointMsg.textContent = err.message || 'Failed to appoint admin.';
            appointMsg.className = 'dialog-message';
          }
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }


    // ── Customer Activity Panel ────────────────────────────────
    const activityList = document.getElementById('customer-activity-list');
    const activityCount = document.getElementById('activity-count');
    const refreshActivityBtn = document.getElementById('refresh-activity-button');

    function formatActivityTimestamp(ts) {
      if (!ts) return '';
      const d = new Date(ts);
      if (isNaN(d.getTime())) return String(ts);
      return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }

    function getActionClass(action) {
      const a = String(action || '');
      if (a.startsWith('CUSTOMER_')) return 'action-customer';
      if (a.startsWith('ADMIN_')) return 'action-admin';
      if (['ADD_FIELD', 'DROP_FIELD', 'RENAME_FIELD', 'MODIFY_FIELD', 'UPDATE_CUSTOM_VALUES'].includes(a)) return 'action-field';
      return 'action-system';
    }

    function makeActivityCard(entry) {
      const card = document.createElement('div');
      card.className = 'activity-card';

      const header = document.createElement('div');
      header.className = 'activity-card-header';

      const badge = document.createElement('span');
      badge.className = 'activity-action-badge ' + getActionClass(entry.action);
      badge.textContent = String(entry.action || 'UNKNOWN').replace(/_/g, ' ');

      const ts = document.createElement('span');
      ts.className = 'activity-timestamp';
      ts.textContent = formatActivityTimestamp(entry.timestamp);

      header.append(badge, ts);

      const body = document.createElement('div');
      body.className = 'activity-card-body';

      const addRow = (label, value, highlight) => {
        if (value === undefined || value === null || value === '') return;
        const row = document.createElement('div');
        row.className = 'activity-detail-row';
        const lbl = document.createElement('span');
        lbl.className = 'activity-detail-label';
        lbl.textContent = label + ':';
        const val = document.createElement('span');
        val.className = 'activity-detail-value' + (highlight ? ' highlight' : '');
        val.textContent = String(value);
        row.append(lbl, val);
        body.appendChild(row);
      };

      if (entry.customerId) addRow('Customer', entry.customerId, true);
      if (entry.customerName) addRow('Name', entry.customerName, false);
      if (entry.adminId) addRow('Admin', entry.adminId + (entry.username ? ' (' + entry.username + ')' : ''), false);
      if (entry.details) addRow('Details', entry.details, false);
      if (Array.isArray(entry.alteredFields) && entry.alteredFields.length) addRow('Changed fields', entry.alteredFields.join(', '), false);

      if (entry.data && typeof entry.data === 'object') {
        const pre = document.createElement('pre');
        pre.className = 'activity-data-pre';
        pre.textContent = JSON.stringify(entry.data, null, 2);
        body.appendChild(pre);
      }

      card.append(header, body);
      return card;
    }

    async function loadActivity() {
      if (!activityList) return;
      try {
        const response = await fetch('/api/alter/activity', { credentials: 'same-origin' });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const result = await response.json();
        const log = result.log || [];
        if (activityCount) activityCount.textContent = log.length + ' record' + (log.length !== 1 ? 's' : '');
        activityList.replaceChildren();
        if (log.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'activity-empty';
          empty.textContent = 'No activity recorded yet.';
          activityList.appendChild(empty);
        } else {
          // Show in chronological order: oldest at top, newest at bottom
          log.forEach(function(entry) { activityList.appendChild(makeActivityCard(entry)); });
          // Scroll to bottom so latest entry is visible
          activityList.scrollTop = activityList.scrollHeight;
        }
      } catch (err) {
        if (activityList) activityList.innerHTML = '<div class="activity-empty">Failed to load activity: ' + err.message + '</div>';
      }
    }

    if (refreshActivityBtn) refreshActivityBtn.addEventListener('click', loadActivity);
    loadActivity();
    // ── End Customer Activity Panel ──────────────────────────────

    try {
      const session = await request(`${API}/session`);
      document.getElementById('admin-username-label').textContent = session.user.username;
      clearSelection();
      await loadRecords(null);
    } catch (error) {
      setStatus(error.message, 'error');
    }
  }
})();
