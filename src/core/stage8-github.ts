import { createHash } from 'node:crypto';
import { isProtectedBranch } from './git-write-safety.js';

const origin = 'https://api.github.com';
const invalidResponse = 'GitHub returned incomplete or unexpected metadata.';
class RequestRejected extends Error {}

function repository(value: string): string {
  if (
    !/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/[a-z\d_.-]{1,100}$/i.test(value) ||
    /^\.{1,2}$/.test(value.split('/')[1] ?? '')
  ) {
    throw new Error('Select a valid owner/repository.');
  }
  return value;
}

function branch(value: string): string {
  if (
    value.length > 250 ||
    !/^[a-z\d_][a-z\d._/-]*$/i.test(value) ||
    value.includes('..') ||
    value.endsWith('.') ||
    value
      .split('/')
      .some((part) => !part || part.startsWith('.') || part.endsWith('.lock'))
  ) {
    throw new Error(
      'Choose a valid branch name using letters, digits, underscores, hyphens, dots, and slashes.',
    );
  }
  return value;
}

function record(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error(invalidResponse);
  return data as Record<string, unknown>;
}

function field(data: unknown, key: string): string {
  const value = record(data)[key];
  if (typeof value !== 'string' || !value) throw new Error(invalidResponse);
  return value;
}

function sha(value: string): string {
  if (!/^[a-f\d]{40}$/i.test(value))
    throw new Error('Expected a full 40-character Git commit SHA.');
  return value.toLowerCase();
}

export function planBranch(repo: string, name: string, commit: string) {
  if (isProtectedBranch(name))
    throw new Error('Choose a branch outside the protected branch names.');
  const request = {
    method: 'POST',
    url: origin + '/repos/' + repository(repo) + '/git/refs',
    body: { ref: 'refs/heads/' + branch(name), sha: sha(commit) },
  };
  return {
    request,
    approval: createHash('sha256')
      .update(JSON.stringify(request))
      .digest('hex'),
  };
}

export class GithubClient {
  constructor(
    private readonly token = process.env.GITHUB_TOKEN,
    private readonly signal?: AbortSignal,
    private readonly send = fetch,
  ) {}

  private async request(url: string, body?: { ref: string; sha: string }) {
    if (!this.token || /\s/.test(this.token))
      throw new RequestRejected('Set GITHUB_TOKEN to a GitHub access token.');
    if (this.signal?.aborted)
      throw new RequestRejected('GitHub request cancelled before sending.');
    const timeout = AbortSignal.timeout(10_000);
    const signal = this.signal
      ? AbortSignal.any([timeout, this.signal])
      : timeout;
    const response = await this.send(url, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal,
      headers: {
        Authorization: 'Bearer ' + this.token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body && { 'Content-Type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
    }).catch(() => {
      throw new Error(
        'GitHub request failed. Check connectivity or cancellation.',
      );
    });
    if (response.status !== (body ? 201 : 200)) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401)
        throw new RequestRejected(
          'GitHub rejected GITHUB_TOKEN. Replace the token.',
        );
      if ([403, 404, 429].includes(response.status))
        throw new RequestRejected(
          'GitHub resource unavailable. Check repository access, token permissions and rate limits.',
        );
      if (body && [409, 422].includes(response.status))
        throw new RequestRejected(
          'GitHub rejected branch creation (HTTP ' +
            response.status +
            '). Check whether the branch exists and whether the selected commit belongs to the repository.',
        );
      throw new Error('GitHub request failed (HTTP ' + response.status + ').');
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error(invalidResponse);
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > 2_000_000) throw new Error(invalidResponse);
        chunks.push(value);
      }
      return {
        data: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown,
        next: /;\s*rel="next"/.test(response.headers.get('link') ?? ''),
      };
    } catch {
      await reader.cancel().catch(() => {});
      throw new Error(invalidResponse);
    } finally {
      reader.releaseLock();
    }
  }

  async auth() {
    return {
      login: field((await this.request(origin + '/user')).data, 'login'),
    };
  }

  async repo(repo: string) {
    const { data } = await this.request(origin + '/repos/' + repository(repo));
    const fullName = field(data, 'full_name');
    const isPrivate = record(data).private;
    if (
      fullName.toLowerCase() !== repo.toLowerCase() ||
      typeof isPrivate !== 'boolean'
    )
      throw new Error(invalidResponse);
    return {
      fullName,
      private: isPrivate,
      defaultBranch: field(data, 'default_branch'),
    };
  }

  async branch(repo: string, name: string) {
    const { data } = await this.request(
      origin +
        '/repos/' +
        repository(repo) +
        '/branches/' +
        encodeURIComponent(branch(name)),
    );
    if (field(data, 'name') !== name) throw new Error(invalidResponse);
    return { name, sha: sha(field(record(data).commit, 'sha')) };
  }

  async list(
    repo: string,
    type: 'issues' | 'pulls' | 'branches',
    limit: number,
  ) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new Error('Choose a limit between 1 and 100.');
    const path = origin + '/repos/' + repository(repo) + '/' + type;
    const items = [];
    for (let page = 1; page <= 10; page++) {
      const { data, next } = await this.request(
        path +
          (type === 'branches' ? '?' : '?state=all&') +
          'per_page=20&page=' +
          page,
      );
      if (!Array.isArray(data) || data.length > 20)
        throw new Error(invalidResponse);
      for (const [index, item] of data.entries()) {
        if (type === 'issues' && 'pull_request' in record(item)) continue;
        if (type === 'branches') {
          const protectedBranch = record(item).protected;
          if (typeof protectedBranch !== 'boolean')
            throw new Error(invalidResponse);
          items.push({
            name: field(item, 'name'),
            sha: sha(field(record(item).commit, 'sha')),
            protected: protectedBranch,
          });
        } else {
          const number = record(item).number;
          const state = field(item, 'state');
          if (
            typeof number !== 'number' ||
            !Number.isSafeInteger(number) ||
            number < 1 ||
            !['open', 'closed'].includes(state)
          )
            throw new Error(invalidResponse);
          items.push({
            type: type === 'issues' ? 'issue' : 'pull-request',
            number,
            title: field(item, 'title'),
            state,
          });
        }
        if (items.length === limit)
          return { items, truncated: next || index + 1 < data.length };
      }
      if (!next) return { items, truncated: false };
    }
    return { items, truncated: true };
  }

  async createBranch(
    repo: string,
    name: string,
    commit: string,
    approval: string,
  ) {
    const plan = planBranch(repo, name, commit);
    if (approval !== plan.approval)
      throw new Error('Approval does not match this branch creation preview.');
    try {
      const { data } = await this.request(plan.request.url, plan.request.body);
      if (
        field(data, 'ref') !== plan.request.body.ref ||
        field(record(data).object, 'type') !== 'commit' ||
        field(record(data).object, 'sha') !== plan.request.body.sha
      )
        throw new Error(invalidResponse);
      return plan.request.body;
    } catch (error) {
      if (error instanceof RequestRejected) throw error;
      // Transport errors can include sensitive request details.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(
        `Branch creation outcome is uncertain. Run "eip github branch ${repo} ${name}" and compare its SHA with ${plan.request.body.sha} before another attempt.`,
      );
    }
  }
}
