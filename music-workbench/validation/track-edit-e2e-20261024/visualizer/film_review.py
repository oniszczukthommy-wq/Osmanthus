"""Auditable, one-round review of an immutable local MP4 and its shot list."""
import hashlib
import json
import math
from pathlib import Path
import re
from threading import BoundedSemaphore, Lock
import uuid

if __package__:
    from . import film_cloud as cloud
    from .film_evidence import inspect_film, silent_intervals
else:
    import film_cloud as cloud
    from film_evidence import inspect_film, silent_intervals


WRITES = Lock()
SLOT = BoundedSemaphore(1)


def _require(test, error='请检查成片和镜头时间表'):
    if not test:
        raise ValueError(error)


def _number(n):
    return type(n) in (float,int) and -1e6<n<1e6 and math.isfinite(n)


def _angle(s):
    return (type(s.get('scene')) is int and 0<=s['scene']<=3
            and type(s.get('lens')) is int and 0<=s['lens']<=5)


def timeline(t):
    _require(isinstance(t,dict) and set(t)=={'songId','ratio','style','start','end','shots'})
    _require(isinstance(t['songId'],str) and re.fullmatch('[a-zA-Z0-9_-]{1,96}',t['songId']))
    _require(t['ratio'] in ('16:9','9:16','1:1','3:4','4:3') and
             type(t['style']) is int and 0<=t['style']<=2)
    _require(_number(t['start']) and _number(t['end']) and 0<=t['start']<t['end'])
    _require(isinstance(t['shots'],list) and 1<=len(t['shots'])<=3000)
    last=t['start']
    for shot in t['shots']:
        _require(isinstance(shot,dict) and _angle(shot) and
                 not set(shot)-{'scene','lens','start','end','locked','clip','steady'})
        _require(all(type(shot.get(key)) is bool for key in ['locked','clip'])
                 and type(shot.get('steady',False)) is bool)
        _require(_number(shot.get('start')) and _number(shot.get('end')) and
                 abs(shot['start']-last)<.0001 and shot['end']>shot['start'])
        last=shot['end']
    _require(abs(t['end']-last)<.0001)
    return t


def movie_shots(t):
    return [dict(s,id=f'shot-{i+1}',start=round(s['start']-t['start'],4),
                 end=round(s['end']-t['start'],4)) for i,s in enumerate(t['shots'])]


def _id(key):
    _require(isinstance(key,str) and re.fullmatch('[a-f0-9]{32}',key),'成片编号无效')
    return key


def _media(folder,key):
    name=_id(key)
    source=folder/(name+'.mp4')
    if source.is_symlink() or not source.is_file() or not (folder/(name+'.json')).is_file():
        raise FileNotFoundError
    return source


def _hash(path):
    value=hashlib.sha256()
    with path.open('rb') as f:
        for part in iter(lambda:f.read(1024*1024), b''):
            value.update(part)
    return value.hexdigest()


def _meta(folder,key):
    return folder.parent/'film-reviews'/(_id(key)+'.json')


def _read(folder,key):
    f=_meta(folder,key)
    return json.loads(f.read_text(encoding='utf-8')) if f.is_file() else {}


def _write(folder,key,record):
    f=_meta(folder,key)
    f.parent.mkdir(exist_ok=True)
    temp=f.with_suffix('.'+uuid.uuid4().hex+'.tmp')
    try:
        temp.write_text(cloud.pack(record),encoding='utf-8')
        temp.replace(f)
    finally:
        temp.unlink(missing_ok=True)


def info(folder,key):
    src=_media(folder,key)
    data=_read(folder,key)
    if data:
        stat=src.stat()
        if [stat.st_size,stat.st_mtime_ns]!=data['stamp']:
            _require(_hash(src)==data['sha256'],'成片内容有变化，请重新导出')
    return dict(enabled=cloud.enabled(),models=cloud.models(),parentId=data.get('parentId'),
                timeline=data.get('timeline'),report=data.get('report'))


def _paired(t,old):
    same=('songId','ratio','start','end','style')
    if not all(t[k]==old[k] for k in same) or len(t['shots'])!=len(old['shots']):
        return False
    for a,b in zip(t['shots'],old['shots']):
        if any(a[k]!=b[k] for k in ('start','end','locked','clip')):
            return False
        if (b['locked'] or b['clip']) and a!=b:
            return False
    return True


def attach(folder,key,body):
    src=_media(folder,key)
    _require(isinstance(body,dict) and not set(body)-{'timeline','parentId'})
    t=timeline(body.get('timeline'))
    parent=body.get('parentId')
    if parent is not None:
        _require(_id(parent)!=key)
        old=info(folder,parent)
        _require(old['report'] and _paired(t,old['timeline']),'原版与新版的选段、锁定或切点不匹配')
    with WRITES:
        previous=_read(folder,key)
        if previous:
            _require(previous['timeline']==t and previous['parentId']==parent,
                     '不能改写原有成片时间表，请重新导出')
        else:
            stat=src.stat()
            _write(folder,key,dict(timeline=t,parentId=parent,sha256=_hash(src),
                                   stamp=[stat.st_size,stat.st_mtime_ns]))
    return info(folder,key)


def _text(obj,field,limit=350,empty=False):
    value=obj.get(field)
    _require(isinstance(value,str) and len(value)<=limit and (empty or value.strip()),
             '模型缺少有效的'+field+'，未应用修改')
    return value.strip()


def _rows(raw,field,ids):
    values=raw.get(field)
    _require(isinstance(values,list) and all(isinstance(v,dict) for v in values)
             and [v.get('id') for v in values]==ids, '模型返回的镜头顺序不完整，已停止')
    return values


def checked_review(raw,shots):
    by_id={s['id']:s for s in shots}
    observations=_rows(raw,'observations',list(by_id))
    issues=raw.get('issues')
    _require(isinstance(issues,list) and len(issues)<=3,'审片意见数量异常')
    checked=[]
    for it in issues:
        _require(isinstance(it,dict) and isinstance(it.get('id'),str) and it['id'] in by_id
                 and it['id'] not in [x['id'] for x in checked],'审片提到了无效或重复镜头')
        s=by_id[it['id']]
        at=it.get('at')
        _require(_number(at) and s['start']-.05<=at<s['end']+.05,'审片时间不在对应镜头里')
        checked.append(dict(id=s['id'],at=min(max(s['start'],at),s['end']-.001),
                            kind='technical' if it.get('kind')=='technical' else 'creative',
                            problem=_text(it,'problem'),evidence=_text(it,'evidence'),fix=_text(it,'fix')))
    return dict(summary=_text(raw,'summary',640),issues=checked,
                observations=[dict(id=o['id'],visual=_text(o,'visual'),audio=_text(o,'audio'))
                              for o in observations])


def checked_director(raw,issues):
    rows=_rows(raw,'decisions',[it['id'] for it in issues])
    for row in rows:
        _require(row.get('action') in ('change','reject','manual'),'分镜导演返回了未知处理方式')
    return dict(decisions=[dict(id=r['id'],action=r['action'],story=_text(r,'story'),
                               reason=_text(r,'reason')) for r in rows],
                comparison=_text(raw,'comparison',500,True))


def assemble(shots,evidence,review,director,camera,calls):
    shots_by_id={s['id']:s for s in shots}
    issues=review['issues']
    checks=_rows(camera,'checks',[it['id'] for it in issues])
    findings=[]
    changes=[]
    for it,decision,check in zip(issues,director['decisions'],checks):
        sid=it['id']
        current=shots_by_id[sid]
        status=check.get('status')
        _require(status in ('accepted','manual','rejected') and _angle(check),
                 '摄影美术镜头编号或复核状态无效')
        reason=_text(check,'check')
        if status=='accepted':
            if (decision['action']!='change' or current['locked'] or current['clip'] or
                    evidence['flags'] or any(x['start']<=it['at']<x['end'] for x in
                    evidence['silence']+evidence['black']) or
                    all(current[k]==check[k] for k in ('scene','lens'))):
                status='manual'
            else:
                change=dict(id=sid,scene=check['scene'],lens=check['lens'],story=decision['story'],
                            reason=_text(check,'reason'))
                if change['scene']==2 and change['lens']==0:
                    change['steady']=True
                changes.append(change)
        findings.append(dict(it,status=status,check=reason))
    count=sum(it['status']=='rejected' for it in findings)
    manual=len(findings)-count-len(changes)
    summary=f'可调整 {len(changes)} 镜 · 待确认 {manual} 项 · 复核驳回 {count} 项'
    if not findings:
        summary='本轮没有提出镜头修改'
    if evidence['flags'] or evidence['black'] or evidence['silence']:
        summary+=' · 请核对技术检测'
    return dict(summary=summary,firstImpression=review['summary'],observations=review['observations'],
                evidence=evidence,issues=findings,changes=changes,calls=calls,
                verdict='revise' if changes else 'keep',comparison=director['comparison'])


def record(folder,key,expected,report):
    with WRITES:
        data=_read(folder,key)
        _require(bool(data) and data['sha256']==expected and _hash(_media(folder,key))==expected,
                 '审片时成片已改变，未保存结果')
        if not data.get('report'):
            _write(folder,key,dict(data,report=report))
    return info(folder,key)


def technical(path,shots):
    result=inspect_film(path,shots)
    _require(result['hasAudio'] and 'timeline_mismatch' not in result['flags'],'音轨缺失或时间表与成片不符')
    result['silence']=silent_intervals(path)
    return result


def review_film(folder,key,body):
    _require(isinstance(body,dict) and set(body)=={'confirmed'} and body['confirmed'] is True,
             '请先确认发送成片和调用模型')
    _require(SLOT.acquire(blocking=False),'已有成片正在审片，请稍后再试')
    try:
        info_data=info(folder,key)
        if info_data['report']:
            return info_data
        _require(cloud.enabled(),'导演组云端审片未启用')
        data=_read(folder,key)
        t=data.get('timeline')
        _require(t and 1.9<=t['end']-t['start']<=60.0001 and len(t['shots'])<=12,
                 '请使用带镜头时间表的 2 至 60 秒成片，最多 12 镜')
        source=_media(folder,key)
        def ensure():
            _require(data['sha256']==_hash(source),'成片已变化，已停止后续调用')
        ensure()
        shots=movie_shots(t)
        e=technical(source,shots)
        raw,first=cloud.watch(source,shots)
        review=checked_review(raw,shots)
        context=dict(shots=shots,tools=cloud.TOOLS,review=review,evidence=e)
        if data['parentId']:
            old=info(folder,data['parentId'])
            old_shots=movie_shots(old['timeline'])
            context['previous']={'changed':[{'id':s['id'],'before':previous,
                'previousVisual':old['report']['observations'][i]['visual']}
                for i,(s,previous) in enumerate(zip(shots,old_shots)) if s!=previous],
                'priorFindings':[x for x in old['report']['issues'] if x['status']=='accepted']}
        ensure()
        decision,second=cloud.propose(context)
        director=checked_director(decision,review['issues'])
        ensure()
        camera,third=cloud.check(source,context,director)
        report=assemble(shots,e,review,director,camera,[first,second,third])
        return record(folder,key,data['sha256'],report)
    finally:
        SLOT.release()
