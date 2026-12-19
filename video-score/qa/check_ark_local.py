"""Offline end-to-end regression. Run with python -B qa/check_ark_local.py."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
from unittest.mock import patch

QA = Path(__file__).resolve().parent
ROOT = QA.parent
sys.path.insert(0, str(ROOT))
import ark_score
import server
import studio_score


class SilentStudio(server.Studio):
    def log_message(self, *args):
        pass


def main():
    with tempfile.TemporaryDirectory(dir=QA, prefix='isolated-score-') as workspace, ExitStack() as resources:
        root = Path(workspace)
        media = root/'media'
        media.mkdir()
        shutil.copyfile(ROOT/'index.html', root/'index.html')
        server.ffmpeg('-f','lavfi','-i','testsrc2=s=320x180:r=24:d=12','-c:v','libx264',root/'fixture.mp4')
        server.ffmpeg('-f','lavfi','-i','sine=d=15',root/'music.wav')
        pcm = (root/'music.wav').read_bytes()
        httpd = ThreadingHTTPServer(('127.0.0.1',0), SilentStudio)
        port = httpd.server_port
        resources.callback(httpd.server_close)
        resources.enter_context(patch.multiple(server, PORT=port, ROOT=root, MEDIA=media))
        resources.enter_context(patch.dict(os.environ, {'OSMANTHUS_ARK_REFERENCE':'video'}))
        resources.enter_context(patch.object(studio_score,'get_key',return_value='synthetic-test-only'))
        resources.enter_context(patch.object(ark_score._http,'open',side_effect=AssertionError('External network calls forbidden')))
        source_url = 'https://qa.tos-cn-beijing.volces.com/reference.mp4'
        audio_url = 'https://qa.tos-cn-beijing.volces.com/music.wav?sig=fixture-signature'
        upload = resources.enter_context(patch.object(ark_score,'upload_reference',return_value=('file-test',source_url)))
        deletion = resources.enter_context(patch.object(ark_score,'delete_reference'))
        download = resources.enter_context(patch.object(ark_score,'download',side_effect=lambda path,url: Path(path).write_bytes(pcm)))
        entered, release = threading.Event(),threading.Event()

        def provider(_key,text,**ref):
            if 'frames' in text:
                assert ref['image'].startswith(b'\xff\xd8\xff')
            else:
                assert ref == {'video_url':source_url}
            if 'concurrent' in text:
                entered.set()
                assert release.wait(10)
            if 'uncertain' in text:
                raise ark_score.ArkError('Mock network disconnect')
            if 'auth' in text:
                raise ark_score.ArkError('Mock permission rejection',403)
            return {'audio_url':audio_url,'request_id':'fixture-req','duration_ms':15000}

        infer = resources.enter_context(patch.object(ark_score,'infer',side_effect=provider))
        thread = threading.Thread(target=httpd.serve_forever,daemon=True)
        thread.start()
        resources.callback(thread.join,5)
        resources.callback(httpd.shutdown)

        def call(path, data=None, mime=None):
            if isinstance(data,(dict,list)):
                data=json.dumps(data).encode()
                mime='application/json'
            connection=HTTPConnection('127.0.0.1',port,timeout=30)
            try:
                connection.request('GET' if data is None else 'POST',path,body=data,
                                   headers={'Content-Type':mime or 'application/octet-stream'})
                resp=connection.getresponse()
                body=resp.read()
                return resp.status, json.loads(body) if 'application/json' in resp.getheader('Content-Type','') else body
            finally:
                connection.close()

        def score(text):
            return call('/api/ark/score',{'id':ident,'prompt':text})

        assert not any(call('/api/examples')[1].values())
        assert f'http://127.0.0.1:{server.EDITOR_PORT}/'.encode() in call('/')[1]
        assert call('/api/ark/status')[1]['configured']
        status, clip=call('/api/video',(root/'fixture.mp4').read_bytes(),'video/mp4')
        assert status==200 and clip['duration']==12
        ident=clip['id']
        folder=media/ident
        assert score('   ')[0]==400
        assert call('/api/ark/score',{'id':'missing','prompt':'okay'})[0]==400
        assert call('/api/ark/score',b'123','text/plain')[0]==415
        assert call('/api/ark/score',b'[]','application/json')[0]==400
        assert infer.call_count == 0 and upload.call_count == 0

        status,first=score('original')
        assert status==200 and first['referenceMode']=='video' and first['durationMs']==15000, (status,first)
        assert (upload.call_count, infer.call_count, download.call_count, deletion.call_count)==(1,1,1,1)
        assert score(' original ')[1]['audio']==first['audio']
        assert (upload.call_count, infer.call_count, download.call_count, deletion.call_count)==(1,1,1,1)
        assert call('/api/video?id='+ident)[1]['latestScore']['audio']==first['audio']
        status,out=call('/api/export',{'id':ident,'audio':first['audio'],'volume':0.7,'original':False})
        assert status==200,(status,out)
        status,mp4=call(out['video'])
        assert status==200 and len(mp4)>10000
        result=root/'result.mp4'
        result.write_bytes(mp4)
        probed=server.info(result)
        assert server.stream(probed,'audio')['codec_name']=='aac' and server.stream(probed,'video')['codec_name']=='h264'
        assert abs(float(probed['format']['duration'])-12)<0.05
        decoded=server.ffmpeg('-i',result,'-vn','-ar','8000','-ac','1','-f','s16le','pipe:1')
        assert len(decoded)>=2*8000*11.95 and max(decoded)>0

        with ThreadPoolExecutor(2) as pool:
            running=pool.submit(score,'concurrent')
            try:
                assert entered.wait(10)
                assert score('concurrent')[0] in (400,409)
            finally:
                release.set()
            assert running.result()[0]==200
        assert infer.call_count == 2 and upload.call_count==2
        assert score('uncertain')[0]==502
        assert score('uncertain')[0] in (400,409)
        assert infer.call_count==3 and deletion.call_count==3
        assert score('auth')[0]==502 and score('auth')[0]==502
        assert infer.call_count==5 and deletion.call_count==5
        original_download=download.side_effect
        download.side_effect=ark_score.ArkError('mock download interruption')
        assert score('resume download')[0]==502 and infer.call_count==6
        assert 'fixture-signature' not in ''.join(p.read_text('utf8') for p in folder.glob('*.json'))
        download.side_effect=original_download
        assert score('resume download')[0]==200 and infer.call_count==6 and upload.call_count==6
        upload.return_value=('file-no-url',None)
        assert score('no url')[0] in (400,502)
        deletion.assert_called_with('synthetic-test-only','file-no-url')
        assert infer.call_count==6
        with patch.dict(os.environ,{'OSMANTHUS_ARK_REFERENCE':'frames'}):
            assert score('frames')[0]==200
        assert upload.call_count==7 and infer.call_count==7
        assert sorted(media.iterdir())==[folder] and not any(p.is_dir() or p.suffix in ('.wav','.tmp') for p in folder.iterdir())
    assert not Path(workspace).exists()
    print('PASS: upload, mix/12s MP4 decode, cache, two concurrent submissions, uncertain inference lock, rejected request recovery, resume download, full-video and inline JPEG, input errors, cleanup. No cloud request.')


if __name__ == '__main__':
    main()
