"""End-to-end local Studio import check. No account requests or user projects."""
from studio_paths import WEB
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid

import numpy as np
import soundfile as sf


def main():
    with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent.parent) as workspace:
        os.environ.update(MUSIC_WORKBENCH_ROOT=workspace, TEMP=workspace, TMP=workspace,
                          PYTHONDONTWRITEBYTECODE='1')
        os.environ.pop('MUSIC_EDITOR_DATA_DIR',None)
        import server
        assert server.ROOT == Path(workspace)
        with server.ThreadingHTTPServer(('127.0.0.1',0),server.Handler) as app:
            threading.Thread(target=app.serve_forever,daemon=True).start()
            try:
                verify(app.server_port,server)
            finally:
                app.shutdown()


def verify(port,server):
    client=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    def call(path,body=None,raw=False):
        data=body if body is None or isinstance(body,bytes) else json.dumps(body).encode()
        with client.open(f'http://127.0.0.1:{port}'+path,data,timeout=40) as res:
            return res.read() if raw else json.load(res)
    def reject(path):
        try:call(path,{})
        except urllib.error.HTTPError as err:
            assert err.code in (409,422)
            return
        raise AssertionError('invalid project accepted')

    if '--music' in sys.argv:
        source=WEB/'assets'/'style-previews'/'chinese-pop.mp3'
        original=io.BytesIO(source.read_bytes())
        audio,sr=sf.read(source,dtype='float32')
        assert sr==44100
        filename='Studio-check.mp3'
    else:
        t=np.arange(4*44100)/44100
        audio=0.09*np.sin(440*np.pi*2*t)+0.13*np.cos(65*np.pi*2*t)*np.exp(-12*(t%0.5))
        original=io.BytesIO()
        sf.write(original,np.stack((audio,audio*0.7),axis=1),44100,format='WAV')
        filename='Studio-check.wav'
    # Option-like names must not break the worker CLI, and truncation must keep the suffix.
    suffix=Path(filename).suffix
    filename='-Studio-check-'+'x'*175+suffix
    expected_title=Path(filename).stem[:180-len(suffix)]
    path='/api/stem-split/jobs'
    uid=call(path+'?filename='+filename,original.getvalue())['id']
    jobpath=path+'/'+uid
    reject(jobpath+'/project')
    deadline=time.monotonic()+1200
    while time.monotonic()<deadline:
        job=call(jobpath)
        if job['status'] in ('ready','error'):break
        time.sleep(2)
    assert job['status']=='ready', job.get('error')
    assert len(job['stems'])==4 and not call('/api/generation/jobs')['stem_projects']
    # Reject one corrupted track without leaving a half-imported project.
    stem=server.STEM_SPLIT.asset(uid,'drums.wav')
    intact=stem.read_bytes()
    stem.write_bytes(intact[:-128])
    reject(jobpath+'/project')
    assert not (server.PROJECTS/uid).exists()
    stem.write_bytes(intact)
    assert call(jobpath+'/project',{})['project_id']==uid
    empty=call('/api/project')
    assert empty['empty']
    p=call('/api/projects/activate',{'target_id':uid,'project_id':empty['id'],'revision':0})['project']
    assert p['frames']==len(audio) and p['sample_rate']==44100 and p['generation_job_id'] is None and p['local_upload']
    tracks={s['id']:s for s in p['tracks']}
    assert set(tracks)=={'vocals','drums','bass','other'}
    for track in tracks.values():
        info=sf.info(io.BytesIO(call(track['audio_url'],raw=True)))
        assert info.frames==len(audio) and info.samplerate==44100
    ctx={'project_id':uid,'revision':0}
    muted=call('/api/track-switch',{**ctx,'track_id':'drums','enabled':False})['controls']
    assert muted['tracks']['drums']['muted']
    ctx['revision']=muted['revision']
    p=call('/api/edit',{**ctx,'command':{'type':'track_mix','track_id':'vocals','gain_db':-6}})['project']
    assert next(s for s in p['tracks'] if s['id']=='vocals')['gain_db']==-6
    ctx['revision']=p['revision']
    p=call('/api/undo',ctx)['project']
    assert next(s for s in p['tracks'] if s['id']=='vocals')['gain_db']==0
    ctx['revision']=p['revision']
    p=call('/api/redo',ctx)['project']
    ctx['revision']=p['revision']
    assert call(jobpath+'/project',{})['project_id']==uid
    rows=call('/api/generation/jobs')['stem_projects']
    assert len(rows)==1 and rows[0]['id']==uid and rows[0]['title']==expected_title
    assert rows[0]['upload_name']==expected_title+suffix
    from visualizer import library, server as visual_server
    visual_server.UPLOADS=server.ROOT/'isolated-uploads'
    library.ROOT=server.ROOT
    song=next(s for s in library.songs() if s['id']==uid.replace('-','')[:12])
    assert song['title']==rows[0]['title'] and sf.info(song['audio']).frames==len(audio)
    assert json.loads(server.ACTIVE_FILE.read_text())['id']==uid
    restored=server.Project(server.project_directory(uid))
    assert restored.state['revision']==ctx['revision'] and restored.state['tracks']['drums']['muted']
    assert restored.state['tracks']['vocals']['gain_db']==-6
    intent=call('/api/mv/source/'+uid)
    assert intent['source_kind']=='current_mix' and intent['revision']==ctx['revision']
    ident=str(uuid.uuid4())
    args={k:intent[k] for k in ('project_id','source_kind','revision','fingerprint','metadata_fingerprint')}
    call('/api/mv/handoffs',{**args,'request_id':ident})
    mix=call('/visualizer/api/mix?id=mix-'+ident)
    assert mix['id']=='mix-'+ident and mix['artist'].endswith('v'+str(ctx['revision']))
    rendered=call('/visualizer'+mix['audio'],raw=True)
    pcm,sr=sf.read(io.BytesIO(rendered),dtype='float32')
    assert sr==44100 and pcm.shape==restored.mix().shape
    assert np.corrcoef(pcm.ravel(),restored.mix().ravel())[0,1]>.98
    for fmt in ['wav','mp3']:
        report=call('/api/export',{**ctx,'format':fmt})
        data=call(report['url'],raw=True)
        assert report['sha256']==hashlib.sha256(data).hexdigest()
        mix,sr=sf.read(io.BytesIO(data),dtype='float32')
        assert sr==44100 and len(mix)==len(audio)
        if fmt=='wav':np.testing.assert_allclose(mix,restored.mix(),atol=2e-7)
    assert call(jobpath+'/source',raw=True)==original.getvalue()
    print('PASS',suffix,len(audio),'frames: live split, validation, import, 4 synced tracks, edit, undo/redo, reopen, visualizer, WAV/MP3, exact upload')


if __name__=='__main__':main()
