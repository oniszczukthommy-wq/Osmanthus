// Read-only link to guided MV projects. All shot and lyric times are original-song seconds.
(() => {
  'use strict';
  const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
  const uuidPattern = new RegExp('^' + uuid + '$');
  const validId = value => typeof value === 'string' && uuidPattern.test(value);
  const generatedPath = new RegExp('^/files/(?:wan3-tasks|seedance25-video|aliyun-video)/' + uuid + '/video[.]mp4$');
  const materialPath = new RegExp('^/files/materials/(' + uuid + ')[.](mp4|mov|webm)$');
  const array = items => Array.isArray(items) ? items : [];
  const validRange = row => Number.isFinite(row?.start) && Number.isFinite(row.end)
                            && row.start >= 0 && row.end > row.start;
  const overlaps = (left, right) => left.start < right.end && left.end > right.start;
  const api = '/mv/api/mv-director';

  async function read(url) {
    const result = await fetch(url, {cache: 'no-store', redirect: 'error', mode: 'same-origin'});
    if (!result.ok) throw Error('无法读取 MV 工程，请确认本机 MV 工作台已经启动');
    return result.json();
  }

  function linked(session, state) {
    const link = session?.musicLink;
    return validId(session?.id) && validId(link?.handoffId) && validId(link.projectId)
      && (link.projectId === state.origin || link.projectId === state.id
          || Object.hasOwn(state.handoffs || {}, link.handoffId));
  }

  function normalize(session) {
    return {
      id: session.id, title: String(session.title || '未命名 MV'),
      url: '/mv/mv-workspace.html?session=' + session.id,
      linkId: session.musicLink.handoffId, projectId: session.musicLink.projectId,
      shots: array(session.plan?.shots).filter(validRange), lyrics: array(session.lyrics),
      planStale: !!session.planStale, shotVideos: session.shotVideos || {},
      importedShots: session.importedShots || {}, generated: session.generated || null,
    };
  }

  async function load(state) {
    const {sessions} = await read(api);
    // Only the detail route checks current shot recipes. Never fetch unrelated projects.
    const matches = array(sessions).filter(s => linked(s, state));
    const projects = [];
    for (const summary of matches) {
      if (!summary.plan?.shots?.length || summary.shotVideos) {
        projects.push(normalize(summary));
        continue;
      }
      const {session} = await read(api + '/' + summary.id);
      if (session?.id === summary.id && linked(session, state)) projects.push(normalize(session));
    }
    return projects;
  }

  function changedAudio(session, state) {
    const versions = new Map(array(state.versions).map(version => [version.id, version]));
    function branch(id) {
      const seen = new Set(), path = [];
      while (id !== 'original') {
        const version = versions.get(id);
        if (!version || seen.has(id) || !validRange(version)) throw Error('歌曲版本记录不完整，请刷新后重试');
        seen.add(id);
        path.push(version);
        id = version.base;
      }
      return path;
    }
    const previous = state.handoffs?.[session.linkId] || 'original';
    const active = state.active || 'original';
    if (previous === active) return [];
    const left = branch(previous), right = branch(active);
    // Edits inherited from the same ancestor on both sides do not invalidate a shot.
    while (left.length && right.length && left.at(-1).id === right.at(-1).id) {
      left.pop();
      right.pop();
    }
    return left.concat(right);
  }

  function slice(lines, shot) {
    // Compare only the interval visible inside this shot. Moving a lyric's end
    // in the next shot must not mark earlier shots with the same clipped span.
    return array(lines).filter(line => validRange(line) && overlaps(line, shot))
      .map(line => ({
        start: Math.round(Math.max(shot.start, line.start) * 10000),
        end: Math.round(Math.min(shot.end, line.end) * 10000),
        text: String(line.text ?? '').trim(),
      }));
  }

  function impact(session, state) {
    const edits = changedAudio(session, state);
    const before = state.handoffs?.[session.linkId] || 'original';
    const previous = array(state.versions).find(v=>v.id===before)?.duration ?? state.original_duration;
    const durationChanged = Number.isFinite(previous) && Number.isFinite(state.duration) &&
      Math.abs(previous-state.duration)>.001;
    return array(session.shots).filter(validRange).map((shot, index) => {
      const reasons = [];
      if (edits.some(edit => overlaps(shot, edit)||edit.operation==='sections')) reasons.push('音频已替换');
      if (durationChanged && shot.end>state.duration+.001) reasons.push('镜头超出新曲尾');
      const baseline = Array.isArray(shot.lyrics) ? shot.lyrics : session.lyrics;
      const old = slice(baseline, shot), current = slice(state.lines, shot);
      if (old.length !== current.length || old.some((line, i) => line.text !== current[i].text)) {
        reasons.push('歌词有变化');
      }
      if (old.length !== current.length || old.some((line, i) =>
            line.start !== current[i].start || line.end !== current[i].end)) {
        reasons.push('字幕时间有变化');
      }
      return {id: shot.id, title: String(shot.name || shot.title || '镜头 ' + (index + 1)),
              checkMouth: !!reasons.length && !!(old.length || current.length),
              durationDelta: durationChanged ? Math.round((state.duration-previous)*1000)/1000 : 0,
              start: shot.start, end: shot.end, reason: reasons.join('、')};
    });
  }

  function files(session) {
    if (!session || session.planStale) return [];
    const result = [], seen = new Set();
    for (const [i, shot] of array(session.shots).entries()) {
      const info = session.importedShots?.[shot.id];
      let url = session.shotVideos?.[shot.id];
      if (info?.selected) {
        const version = array(info.versions).find(v => v.id === info.selected);
        const match = typeof version?.url === 'string' && materialPath.exec(version.url);
        if (info.valid !== true || !match || version.materialId !== match[1]) continue;
        url = version.url;
      } else if (typeof url !== 'string' || !generatedPath.test(url)) continue;
      if (seen.has(url)) continue;
      seen.add(url);
      const name = '镜头-' + String(i + 1).padStart(2, '0') + url.slice(url.lastIndexOf('.'));
      result.push({name, url: '/mv' + url});
    }
    // Older projects sometimes retain only their final movie. Never include
    // history, stale renders, previews, arbitrary uploads or external URLs.
    const movie = session.generated;
    if (!result.length && validId(movie?.id) && movie.url === '/files/mv-director/' + movie.id + '/mv.mp4') {
      result.push({name: 'MV-成片.mp4', url: '/mv' + movie.url});
    }
    return result;
  }

  // The local director reads current clip metadata and pricing only. Never submit from this view.
  async function lipEstimate(session, shotId) {
    if(!validId(session?.id) || session.planStale || !array(session.shots).some(s=>s.id===shotId))
      throw Error('请先核对原分镜');
    const {estimate} = await read(api+'/'+session.id+'/relip-quote?shot_id='+encodeURIComponent(shotId));
    if(estimate?.shot_id!==shotId || !Number.isFinite(estimate.estimatedCostCny) || estimate.estimatedCostCny<0)
      throw Error('该镜头暂无可核实的费用');
    return {price:estimate.estimatedCostCny,available:estimate.available===true};
  }
  window.RefineMV = Object.freeze({load, impact, files, lipEstimate});
})();

// Shared by the editing rooms, including the singers and vocal tabs.
(() => {
  let active = false;
  window.confirmMusicAction = ({title, message, accept, cancel='取消', danger=false}) => {
    if (active) return Promise.resolve(false);
    const dialog = document.createElement('dialog');
    dialog.className = 'music-confirm';
    dialog.setAttribute('aria-labelledby','music-confirm-title');
    dialog.setAttribute('aria-describedby','music-confirm-message');
    dialog.innerHTML = '<form method="dialog"><h2 id="music-confirm-title"></h2>' +
      '<p id="music-confirm-message"></p><div class="music-confirm-controls">' +
      '<button type="submit" value="cancel" autofocus></button>' +
      '<button type="submit" value="approve"></button></div></form>';
    dialog.querySelector('h2').textContent = title;
    dialog.querySelector('p').textContent = message;
    dialog.querySelector('[value=cancel]').textContent = cancel;
    const action = dialog.querySelector('[value=approve]');
    action.textContent = accept;
    action.className = danger ? 'music-danger' : 'light';
    dialog.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.repeat && ['Enter',' '].includes(event.key)) event.preventDefault();
    });
    active = true;
    document.body.append(dialog);
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        active = false;
        dialog.remove();
        resolve(dialog.returnValue === 'approve');
      }, {once:true});
      dialog.showModal();
    });
  };
})();
