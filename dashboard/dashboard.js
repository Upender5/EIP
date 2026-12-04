/* global document, fetch, AbortController, URL */

const element = (id) => document.getElementById(id);
const selector = element('project');
const results = element('results');
const status = element('status');
const buttons = [...document.querySelectorAll('[data-view]')];
const titles = {
  analysis: 'Repository analysis',
  workflow: 'Workflow status',
  recommendations: 'Recommendations',
};
let token = '';
let view = 'analysis';
let request;

function node(tag, value, className) {
  const output = document.createElement(tag);
  if (value !== undefined) output.textContent = value;
  if (className) output.className = className;
  return output;
}

function message(text) {
  status.textContent = text;
}

async function api(path, signal) {
  const response = await fetch('/api/' + path, {
    headers: { Authorization: 'Bearer ' + token },
    signal,
    cache: 'no-store',
    credentials: 'omit',
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? 'Dashboard request failed.');
  return body;
}

function metrics(entries) {
  const grid = node('div', undefined, 'stats');
  for (const [label, value] of entries) {
    const card = node('div', undefined, 'metric');
    card.append(node('span', label, 'muted'), node('strong', value));
    grid.append(card);
  }
  return grid;
}

function table(labels, rows) {
  const wrapper = node('div', undefined, 'table');
  const grid = node('table');
  const header = grid.createTHead().insertRow();
  for (const label of labels) {
    const cell = node('th', label);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = grid.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.append(node('td', value));
  }
  wrapper.append(grid);
  return wrapper;
}

function renderAnalysis(data) {
  results.append(
    metrics([
      ['Files discovered', data.fileCount],
      ['Technology signals', data.evidenceCount],
      ['Scan warnings', data.warningCount],
      ['Scan', data.complete ? 'Complete' : 'Partial'],
    ]),
    node('h2', 'Technology evidence'),
  );
  if (!data.evidence.length)
    results.append(node('p', 'No configured technology signals found.'));
  else
    results.append(
      table(
        ['Technology', 'Manifest'],
        data.evidence.map((item) => [item.technology, item.manifest]),
      ),
    );
  if (data.evidenceCount > data.evidence.length)
    results.append(node('p', 'Showing the first 100 evidence records.'));
}

function renderWorkflow(data) {
  results.append(
    metrics([
      ['Run status', data.status],
      ['Tasks', data.tasks.length],
    ]),
    node('p', data.objective),
    table(
      ['Task', 'State', 'Attempts', 'Duration', 'Review'],
      data.tasks.map((task) => [
        task.id,
        task.state,
        task.attempts,
        task.durationMs + ' ms',
        task.failure ?? (task.needsAttention ? 'Needs attention' : '—'),
      ]),
    ),
  );
}

function evidenceLink(label, source) {
  const url = URL.canParse(source) ? new URL(source) : null;
  if (url?.protocol !== 'https:' || url.username || url.password)
    return node('span', label);
  const link = node('a', label);
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noreferrer noopener';
  return link;
}

function renderRecommendations(data) {
  results.append(
    node('p', data.objective),
    metrics([
      ['Assessment date', data.asOf],
      ['Eligible leaders', data.leaders.join(', ') || 'None'],
    ]),
    node('p', data.decision),
  );
  if (data.preference)
    results.append(node('p', 'Stated preference · ' + data.preference));
  for (const item of data.alternatives) {
    const detail = node('details', undefined, 'candidate');
    detail.append(
      node(
        'summary',
        item.name + ' · ' + item.score + '/100 · ' + item.eligibility,
      ),
      node(
        'p',
        'Review status · ' +
          item.reviewStatus +
          ' · Confidence · ' +
          item.confidence,
      ),
      node('p', 'Lifecycle · ' + item.lifecycle.status),
      evidenceLink('Research record', item.provenance),
    );
    for (const reason of item.reasons) detail.append(node('p', reason));
    for (const evidence of item.lifecycle.evidence) {
      const citation = node('p');
      citation.append(
        node('span', evidence.basis + ' '),
        evidenceLink('Lifecycle source', evidence.source),
      );
      detail.append(citation);
    }
    results.append(detail);
  }
}

const renderers = {
  analysis: renderAnalysis,
  workflow: renderWorkflow,
  recommendations: renderRecommendations,
};

async function refresh() {
  request?.abort();
  const current = new AbortController();
  request = current;
  const project = selector.value;
  const selectedView = view;
  element('title').textContent = titles[view];
  element('project-name').textContent =
    selector.selectedOptions[0]?.textContent ?? '';
  results.replaceChildren();
  for (const button of buttons)
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  if (!project) {
    message('No projects are assigned to this account.');
    return;
  }
  message('Loading ' + titles[view].toLowerCase() + '…');
  try {
    const data = await api('projects/' + project + '/' + view, current.signal);
    if (current.signal.aborted) return;
    renderers[selectedView](data);
    message('');
  } catch (error) {
    if (!current.signal.aborted) message(error.message);
  }
}

document.querySelector('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = event.currentTarget.querySelector('button');
  submit.disabled = true;
  token = element('token').value;
  element('token').value = '';
  message('Connecting…');
  try {
    const profile = await api('projects');
    selector.replaceChildren(
      ...profile.projects.map((project) => {
        const option = node('option', project.name);
        option.value = project.id;
        return option;
      }),
    );
    element('account').textContent =
      profile.user.id + ' · ' + profile.user.role;
    for (const button of buttons)
      button.hidden =
        profile.user.role !== 'reviewer' && button.dataset.view !== 'analysis';
    for (const id of ['report', 'workspace']) element(id).hidden = false;
    element('connect').hidden = true;
    selector.focus();
    await refresh();
  } catch (error) {
    token = '';
    message(error.message);
    element('token').focus();
  } finally {
    submit.disabled = false;
  }
});

for (const button of buttons)
  button.addEventListener('click', () => {
    view = button.dataset.view;
    void refresh();
  });
selector.addEventListener('change', refresh);
element('refresh').addEventListener('click', refresh);
element('disconnect').addEventListener('click', () => {
  request?.abort();
  token = '';
  view = 'analysis';
  selector.replaceChildren();
  results.replaceChildren();
  for (const id of ['report', 'workspace']) element(id).hidden = true;
  element('connect').hidden = false;
  message('');
  element('token').focus();
});
