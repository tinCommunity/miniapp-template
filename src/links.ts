// The "Links" page: every kind of link a mini app has and how each behaves inside tin.bar.
import { TINBAR_ORIGIN } from './config';
import type { Texts } from './i18n';
import { basePath, current, go, onRoute, routeLink } from './router';
import type { Session } from './tin/session';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
};

/** Builds the page into `root`; it follows the route by itself (links, back, tin.bar back). */
export function mountLinks(root: HTMLElement, s: Session, T: Texts, showError: (e: unknown) => void): void {
    const L = T.links;
    const card = (title: string, hint?: string) => {
        const box = el('section', 'card');
        box.append(el('h2', '', title));
        if (hint) box.append(el('p', 'muted small', hint));
        root.append(box);
        return box;
    };
    const button = (text: string, onClick: () => void, cls = 'btn small') => {
        const b = el('button', cls, text);
        b.type = 'button';
        b.onclick = onClick;
        return b;
    };
    const row = (...items: Node[]) => {
        const r = el('div', 'row');
        r.append(...items);
        return r;
    };

    // ---------- where we are: the app address and the tin.bar link to this place ----------
    const here = card(L.hereTitle, L.hereHint);
    const hereKv = el('dl', 'kv');
    const appAddr = el('dd', 'mono');
    const tinbarAddr = el('dd', 'mono');
    hereKv.append(el('dt', '', L.appAddress), appAddr, el('dt', '', L.tinbarAddress), tinbarAddr);
    const copied = el('span', 'muted small');
    here.append(
        hereKv,
        row(
            button(L.copy, () => {
                navigator.clipboard
                    .writeText(tinbarAddr.textContent ?? '')
                    .then(() => (copied.textContent = L.copied))
                    .catch(showError);
            }),
            copied,
        ),
    );

    // ---------- the current sub-page (links/a, links/b) ----------
    const sub = card(L.subTitle);
    const subBody = el('div', 'stack');
    sub.append(subBody);

    // ---------- 1. pages of the app: pushState ----------
    card(L.pagesTitle, L.pagesHint).append(
        row(
            routeLink('links/a', L.pageA),
            routeLink('links/b', L.pageB),
            routeLink('links/a?item=42', L.pageWithQuery),
        ),
    );

    // ---------- 2. replaceState: tabs that do not go into "back" ----------
    const tabs = card(L.replaceTitle, L.replaceHint);
    const tabRow = el('div', 'row');
    tabs.append(tabRow);
    const renderTabs = () => {
        const { path, query } = current();
        const active = query.get('tab') ?? '1';
        tabRow.replaceChildren(
            ...['1', '2', '3'].map((n) =>
                button(
                    `${L.tab} ${n}`,
                    () => {
                        const q = new URLSearchParams(current().query);
                        q.set('tab', n);
                        go(`${path}?${q}`, { replace: true });
                    },
                    n === active ? 'btn small' : 'btn small secondary',
                ),
            ),
        );
    };

    // ---------- 3. back from the app ----------
    card(L.backTitle, L.backHint).append(
        row(button(L.back, () => history.back()), button(L.back2, () => history.go(-2))),
    );

    // ---------- 4. anchors (#) ----------
    const anchorCard = card(L.anchorTitle, L.anchorHint);
    const anchor = el('a', 'link', L.anchorLink);
    anchor.href = '#links-anchor';
    const target = el('p', 'muted small', L.anchorTarget);
    target.id = 'links-anchor';
    anchorCard.append(anchor, target);

    // ---------- 5. external sites ----------
    const plain = el('a', 'link', L.plainBlank);
    plain.href = 'https://ton.org';
    plain.target = '_blank';
    plain.rel = 'noopener';
    card(L.externalTitle, L.externalHint).append(
        row(button(L.openExternal, () => void s.openLink('https://ton.org').catch(showError))),
        plain,
        el('p', 'muted small', L.plainBlankHint),
    );

    // ---------- 6. tin.bar pages ----------
    card(L.tinbarTitle, L.tinbarHint).append(
        row(
            button(L.tinbarMarket, () => void s.openLink(`${TINBAR_ORIGIN}/market`).catch(showError)),
            button(L.tinbarApps, () => void s.openLink(`${TINBAR_ORIGIN}/apps`).catch(showError)),
        ),
    );

    // ---------- 7. a full page load (not recommended) ----------
    const reload = el('a', 'link', L.reloadLink);
    reload.href = `${basePath}links/b`;
    card(L.reloadTitle, L.reloadHint).append(reload);

    function render(): void {
        const { path, query } = current();
        appAddr.textContent = location.pathname + location.search;
        const rel = path + (query.toString() ? `?${query}` : '');
        tinbarAddr.textContent = `${TINBAR_ORIGIN}/app/${s.context.app.slug}${rel ? `/${rel}` : ''}`;
        copied.textContent = '';

        const page = path === 'links/a' ? 'A' : path === 'links/b' ? 'B' : null;
        sub.hidden = page === null;
        subBody.replaceChildren();
        if (page) {
            subBody.append(el('h3', '', L.onPage(page)));
            const item = query.get('item');
            if (item) subBody.append(el('p', '', L.item(item)));
            subBody.append(
                row(
                    button(L.back, () => history.back()),
                    button(L.replaceWith(page === 'A' ? 'B' : 'A'), () =>
                        go(page === 'A' ? 'links/b' : 'links/a', { replace: true }),
                    ),
                    routeLink('links', L.toLinks),
                ),
            );
        }
        renderTabs();
    }
    onRoute(render);
    render();
}
