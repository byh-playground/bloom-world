import { inspectWorkflow } from '../compliance.mjs';
import { spawnSync } from 'node:child_process';

// Query the managed repositories by name. Only an explicit --all requests organization metadata.
const fields = `
    name url isArchived
    defaultBranchRef { name target { oid ... on Commit { statusCheckRollup { state } } } }
    pullRequests(first:10,states:OPEN,orderBy:{field:UPDATED_AT,direction:DESC}) {
        totalCount nodes { number title url commits(last:1) { nodes { commit {
            statusCheckRollup { state }
        } } } }
    }
`;
function query(organization, text, cursor) {
    const args = ['api', 'graphql', '-f', 'org=' + organization, '-f', 'query=' + text];
    if (cursor) args.push('-f', 'cursor=' + cursor);
    const result = spawnSync('gh', args, {
        encoding: 'utf8',
        timeout: 45000,
        maxBuffer: 32 * 1024 ** 2,
    });
    if (result.error) throw result.error;
    // GraphQL can include useful partial data even on an error exit.
    const response = result.stdout && JSON.parse(result.stdout);
    if (!response?.data) throw Error(response?.errors?.[0]?.message || result.stderr.trim() || 'GitHub 조회 실패');
    return response;
}

function summarize(organization, id, repo) {
    const branch = repo?.defaultBranchRef;
    const prs = (repo?.pullRequests?.nodes ?? []).map((pr) => ({
        number: pr.number,
        title: pr.title,
        url: pr.url,
        ci: pr.commits.nodes[0]?.commit.statusCheckRollup?.state || 'NONE',
    }));
    return {
        summary: {
            url: repo?.url || 'https://github.com/' + organization + '/' + id,
            branch: branch?.name ?? null,
            sha: branch?.target.oid ?? null,
            ci: branch?.target.statusCheckRollup?.state || 'NONE',
            prs,
            prCount: repo?.pullRequests?.totalCount ?? null,
            note: !repo ? '조회 불가' : repo.isArchived ? '보관됨' : !branch ? '기본 브랜치 없음' : '',
        },
        checks: inspectWorkflow(repo?.workflows),
    };
}

export function inspectRepositories(organization, targets, all) {
    const repos = new Map();
    const warnings = [];
    if (targets.length) {
        const selections = targets.map(
            (name, i) => `r${i}: repository(owner:$org,name:${JSON.stringify(name)}) { ...managed }`,
        );
        const result = query(
            organization,
            `
            query($org:String!) { ${selections.join('\n')} }
            fragment managed on Repository {
                ${fields}
                workflows: object(expression:"HEAD:.github/workflows") {
                    ... on Tree { entries { name object { ... on Blob { text isTruncated } } } }
                }
            }`,
        );
        for (const error of result.errors ?? []) warnings.push(error.message);
        targets.forEach((id, i) => repos.set(id, summarize(organization, id, result.data['r' + i])));
    }
    if (all) {
        try {
            let cursor;
            do {
                const response = query(
                    organization,
                    `
                    query($org:String!, $cursor:String) {
                        organization(login:$org) {
                            repositories(first:50,after:$cursor,orderBy:{field:NAME,direction:ASC}) {
                                pageInfo {hasNextPage endCursor}
                                nodes { ${fields} }
                            }
                        }
                    }`,
                    cursor,
                );
                const page = response.data.organization.repositories;
                for (const error of response.errors ?? []) warnings.push(error.message);
                for (const repo of page.nodes) {
                    if (!repo || repos.has(repo.name)) continue;
                    repos.set(repo.name, summarize(organization, repo.name, repo));
                }
                cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
            } while (cursor);
        } catch (error) {
            warnings.push('조직 목록 일부 또는 전체를 조회하지 못했습니다. ' + error.message);
        }
    }
    return { repos, warnings };
}
