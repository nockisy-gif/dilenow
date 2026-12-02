/* ==========================================================================
   ЛЕНТА — все публикации (видео и фото) всех игроков, новые сверху.
   Подписка живая: как только кто-то опубликовал — карточка сама появляется вверху.
   Подключается ПОСЛЕ social.js. Использует: db, $, esc, toast, curUser, isAdmin, playersById,
   openUser, openReels, openComments, toggleLike, deleteMedia (всё это уже есть на сайте).
   Удали <script src="feed.js"> и страницу #page-feed — остальной сайт продолжит работать как раньше.
   ========================================================================== */
(function () {
    'use strict';

    const PAGE = 'page-feed', STEP = 24;
    let items = [], limit = STEP, unsub = null, ready = false, more = false, failed = false;
    let shown = '', seen = null;                                   // shown — «отпечаток» уже нарисованного; seen — id, которые зритель уже видел

    const pageEl = () => $(PAGE);
    const listEl = () => $('feed-list');
    const active = () => !!pageEl() && pageEl().classList.contains('active');

    function ago(ts) {
        const s = Math.max(0, Math.floor((Date.now() - (Number(ts) || 0)) / 1000));
        if (s < 45) return 'только что';
        const m = Math.round(s / 60); if (m < 60) return m + ' мин назад';
        const h = Math.round(m / 60); if (h < 24) return h + ' ч назад';
        const d = Math.round(h / 24); if (d < 7) return d + ' дн назад';
        return new Date(ts).toLocaleDateString('ru', { day: '2-digit', month: '2-digit', year: '2-digit' });
    }

    // ---------- подписка на коллекцию публикаций ----------
    function start() {
        if (unsub) return;
        failed = false;
        unsub = db.collection('videos').orderBy('ts', 'desc').limit(limit).onSnapshot(sn => {
            items = sn.docs.map(d => ({ ...d.data(), id: d.id }));
            more = sn.size >= limit;
            ready = true; failed = false;
            if (active()) render();
        }, err => {
            console.error('feed', err);
            failed = true; ready = true;
            if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
            if (active()) render(true);
        });
    }
    function restart() { if (unsub) { try { unsub(); } catch (e) {} unsub = null; } start(); }

    // ---------- отрисовка ----------
    // «структура» — всё, что требует перерисовки карточек; лайки обновляем на месте, чтобы ролики не мигали
    function sig() {
        const who = (curUser ? curUser.uid : '') + (isAdmin ? '!' : '');
        return who + '#' + more + '#' + items.map(v => {
            const p = playersById.get(v.authorId) || {};
            return [v.id, v.desc || '', p.displayName || '', p.avatarUrl || ''].join('|');
        }).join('~');
    }
    const likeSig = () => items.map(v => (v.likes || 0) + ':' + ((curUser && (v.likedBy || []).includes(curUser.uid)) ? 1 : 0)).join(',');
    let shownLikes = '';
    function patchLikes() {
        const cards = listEl().querySelectorAll('.feed-card');
        items.forEach((v, i) => {
            const b = cards[i] && cards[i].querySelector('.feed-like'); if (!b) return;
            const liked = !!(curUser && (v.likedBy || []).includes(curUser.uid));
            b.classList.toggle('on', liked);
            b.querySelector('span').textContent = liked ? '❤️' : '🤍';
            b.querySelector('i').textContent = v.likes || 0;
        });
    }

    function card(v, i) {
        const p = playersById.get(v.authorId) || {};
        const name = p.displayName || p.username || v.authorId || 'Игрок';
        const liked = !!(curUser && (v.likedBy || []).includes(curUser.uid));
        const canDel = !!(curUser && (v.authorUid === curUser.uid || isAdmin));
        const ava = p.avatarUrl && !String(p.avatarUrl).startsWith('blob:')
            ? `<img src="${esc(p.avatarUrl)}" alt="" loading="lazy">`
            : `<span class="feed-ph">${esc(String(name).trim().charAt(0).toUpperCase() || '?')}</span>`;
        const media = v.kind === 'photo'
            ? `<img src="${esc(v.url)}" loading="lazy" alt="">`
            : `<video src="${esc(v.url)}#t=0.1" preload="metadata" muted playsinline></video><span class="feed-play" aria-hidden="true">▶</span>`;
        return `<article class="feed-card ${seen && !seen.has(v.id) ? 'fresh' : ''}" data-fi="${i}">
            <header class="feed-head">
                <button type="button" class="feed-ava" data-f="profile" aria-label="Профиль">${ava}</button>
                <div class="feed-who"><b data-f="profile">${esc(name)}</b><small>${esc(p.username || '@' + (v.authorId || ''))} · ${ago(v.ts)}</small></div>
                <span class="feed-kind">${v.kind === 'photo' ? '📷 Фото' : '🎥 Видео'}</span>
            </header>
            <div class="feed-media ${v.kind === 'photo' ? 'photo' : 'video'}" data-f="open" role="button" tabindex="0" aria-label="Открыть на весь экран">${media}</div>
            ${v.desc ? `<p class="feed-desc">${esc(v.desc)}</p>` : ''}
            <footer class="feed-actions">
                <button type="button" data-f="like" class="feed-like ${liked ? 'on' : ''}"><span>${liked ? '❤️' : '🤍'}</span><i>${v.likes || 0}</i></button>
                <button type="button" data-f="comments">💬 Комментарии</button>
                ${canDel ? '<button type="button" data-f="del" class="feed-del" title="Удалить публикацию">🗑</button>' : ''}
            </footer>
        </article>`;
    }

    function render(force) {
        const box = listEl(); if (!box) return;
        if (!ready) { box.innerHTML = '<p class="muted feed-empty">Загрузка ленты…</p>'; $('feed-more').hidden = true; return; }
        if (failed) {
            box.innerHTML = '<p class="muted feed-empty">Не удалось загрузить ленту. <button type="button" class="btn btn-sm btn-ghost" data-f="retry">Повторить</button></p>';
            $('feed-more').hidden = true; shown = ''; return;
        }
        const s = sig();
        if (!force && s === shown) {                               // карточки те же — не трогаем видео, чтобы не мигали
            const l = likeSig(); if (l !== shownLikes) { shownLikes = l; patchLikes(); }
            return;
        }
        shown = s; shownLikes = likeSig();
        box.innerHTML = items.length
            ? items.map(card).join('')
            : '<p class="muted feed-empty">Пока никто ничего не опубликовал. Стань первым — загрузи видео или фото в своём профиле.</p>';
        $('feed-more').hidden = !more;
        $('feed-more').disabled = false; $('feed-more').textContent = 'Показать ещё';
        if (!seen) seen = new Set();
        items.forEach(v => seen.add(v.id));                        // всё, что уже показали, больше не «новое»
    }

    // ---------- действия на карточках ----------
    document.addEventListener('click', e => {
        const box = listEl();
        if (!box || !box.contains(e.target)) return;
        const b = e.target.closest('[data-f]'); if (!b) return;
        const f = b.dataset.f;
        if (f === 'retry') { ready = false; render(); restart(); return; }
        const cardEl = b.closest('.feed-card'); if (!cardEl) return;
        const i = Number(cardEl.dataset.fi), v = items[i]; if (!v) return;
        switch (f) {
            case 'profile': return openUser(v.authorId);
            case 'open': return openReels(items, i);
            case 'like': return toggleLike(v, b);
            case 'comments': openReels(items, i); return openComments(v);
            case 'del': return deleteMedia(v);                     // подписка сама уберёт карточку
        }
    });
    document.addEventListener('keydown', e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const t = e.target;
        if (t && t.matches && t.matches('.feed-media[data-f="open"]')) { e.preventDefault(); t.click(); }
        else if (t && t.matches && t.matches('.stat-link')) { e.preventDefault(); t.click(); }
    });
    $('feed-more').addEventListener('click', () => {
        const btn = $('feed-more'); btn.disabled = true; btn.textContent = 'Загрузка…';
        limit += STEP; restart();
    });

    // ---------- когда открывается вкладка «Лента» ----------
    // следим за самой страницей: так лента оживает при любом способе перехода (меню, кнопка, клик по «Публикаций»)
    if (pageEl()) new MutationObserver(() => { if (active()) { start(); render(); } }).observe(pageEl(), { attributes: true, attributeFilter: ['class'] });

    // имена и аватарки игроков подгрузились позже публикаций — обновим карточки
    window.feedPlayersChanged = function () { if (active() && ready) render(); };
})();
