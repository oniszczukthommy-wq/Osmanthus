"""Local upload-to-stems jobs. Only explicit Studio imports create projects."""
from __future__ import annotations
from json_compat import read_json_text
import argparse, hashlib, json, os, re, shutil, subprocess, sys, tempfile, threading, time, uuid
from importlib.util import find_spec
from pathlib import Path
from media_paths import media_file
from prepared_cache import prepared_assets_valid
from project import ROOT, initial_state, save_json
from runtime_support import check_process, media_binary
from separation_models import fine_problem, fine_repo

MAX_BYTES = 150 * 1024 * 1024
MAX_SECONDS = 600
EXTENSIONS = {'.mp3', '.wav', '.flac', '.m4a'}
LABELS = {'vocals':'人声', 'drums':'鼓组', 'bass':'贝斯', 'other':'其他伴奏'}

def dependency_problem():
    # The worker runs with this interpreter. Check availability without importing Torch.
    if any(find_spec(name) is None for name in ('numpy', 'soundfile', 'torch', 'torchaudio', 'demucs')):
        return '本机缺少分轨组件，请安装音频工具后重启桂花。'
    return None

def valid_id(value):
    try: return str(uuid.UUID(value)) == value
    except (ValueError, TypeError, AttributeError): return False

def alive(pid):
    try:
        if not isinstance(pid, int) or pid <= 0: return False
        check_process(pid); return True
    except (OSError, ValueError, OverflowError): return False

class StemSplit:
    def __init__(self, root=ROOT):
        self.root=Path(root).resolve(); self.directory=self.root/'.local'/'stem-split-jobs'
        self.directory.mkdir(parents=True,exist_ok=True); self.lock=threading.RLock(); self.children=[]

    def read(self, identifier):
        if not valid_id(identifier): raise ValueError('找不到分轨任务')
        try: state=json.loads((self.directory/identifier/'state.json').read_text(encoding='utf-8'))
        except (OSError, ValueError): raise ValueError('找不到分轨任务')
        if (state.get('status') in ('queued','processing') and state.get('pid') and not alive(state['pid'])) or (state.get('status')=='queued' and not state.get('pid') and time.time()-state.get('created_at',0)>120):
            state.update(status='error',error='分轨任务中断，请重新上传',finished_at=time.time()); save_json(self.directory/identifier/'state.json',state)
        return state

    def public(self, state):
        identifier=state['id']; status=state['status']
        result={k:state.get(k) for k in ('id','status','error','filename')}
        result.update(quality=state.get('quality','standard'),model=state.get('model','htdemucs'),processing_seconds=state.get('processing_seconds'))
        result['stems']=[{'id':name,'label':label,'url':f'/api/stem-split/jobs/{identifier}/stems/{name}.wav'} for name,label in LABELS.items()] if status=='ready' else []
        return result

    def asset(self, identifier, name):
        if name not in {x+'.wav' for x in LABELS}: raise ValueError('找不到分轨文件')
        if self.read(identifier)['status']!='ready': raise ValueError('分轨尚未完成')
        path=self.directory/identifier/'output'/name
        if path.is_symlink() or not path.is_file(): raise ValueError('找不到分轨文件')
        return path

    def imported(self):
        """Uploaded projects are local songs, never provider generation jobs."""
        rows=[]
        for file in (self.root/'projects').glob('*/upload.json'):
            if not valid_id(file.parent.name) or not (file.parent/'data'/'project.json').is_file():continue
            try:
                row=json.loads(read_json_text(file))
                if row['id']==file.parent.name:rows.append(row)
            except (OSError,ValueError,KeyError,TypeError):continue
        return sorted(rows,key=lambda row:row.get('created_at',0),reverse=True)

    def source(self, identifier):
        if not valid_id(identifier):raise ValueError('无效任务')
        folder=self.root/'projects'/identifier
        if (folder/'upload.json').is_file():
            extension=json.loads(read_json_text(folder/'upload.json'))['extension']
            return media_file(folder,'upload'+extension,EXTENSIONS)
        state=self.read(identifier)
        if state['status']!='ready':raise ValueError('分轨尚未完成')
        return media_file(self.directory/identifier,'source'+state['extension'],EXTENSIONS)

    def to_project(self, identifier):
        """Publish one project per split, keeping later edits on every reopen."""
        if not valid_id(identifier):raise ValueError('无效任务')
        with self.lock:
            target=self.root/'projects'/identifier
            if target.exists():
                if (target/'upload.json').is_file() and (target/'data'/'project.json').is_file():
                    return {'project_id':identifier}
                raise RuntimeError('工程目录已有其他数据，未覆盖文件')
            state=self.read(identifier)
            if state['status']!='ready':raise ValueError('分轨尚未完成')
            folder=self.directory/identifier
            output=folder/'output'
            upload=self.source(identifier)
            try:
                meta=json.loads(read_json_text(output/'preparation.json'))
                with (folder/'decoded.wav').open('rb') as audio:
                    digest=hashlib.file_digest(audio,'sha256').hexdigest()
                if (meta.get('project_id')!=identifier or
                        not prepared_assets_valid(output,meta,digest,model=state.get('model','htdemucs'))):
                    raise ValueError('分轨音源或轨道不匹配，无法创建工程，请重新分离')
                title=Path(state['filename']).stem.strip() or '上传歌曲'
                meta.pop('generation_job_id',None)
                meta.update(provider='local_upload',song_title=title,source=str(target/'decoded.wav'))
                item={'id':identifier,'title':title,'style':'本地分轨','project_ready':True,
                      'duration_seconds':meta['duration_seconds'],'created_at':time.time(),
                      'upload_name':state['filename'],'extension':state['extension']}
                target.parent.mkdir(exist_ok=True)
                # Keep immutable WAVs without doubling disk usage. The editable
                # state and preview cache are independent of the separation job.
                with tempfile.TemporaryDirectory(dir=target.parent) as staging:
                    temp=Path(staging)/identifier
                    data=temp/'data';data.mkdir(parents=True)
                    files=[(upload,temp/('upload'+state['extension'])),(folder/'decoded.wav',temp/'decoded.wav')]
                    for key in [*LABELS,'baseline','original']:
                        wav=media_file(output,key+'.wav',{'.wav'})
                        files.append((wav,data/wav.name))
                    for src,dest in files:
                        try:os.link(src,dest)
                        except OSError:shutil.copyfile(src,dest)
                    save_json(data/'preparation.json',meta)
                    save_json(data/'project.json',initial_state(meta,LABELS))
                    save_json(temp/'upload.json',item)
                    temp.rename(target)
            except OSError as exc:
                raise RuntimeError('无法保存分轨工程，请检查音频文件和本机可用空间后重试') from exc
            return {'project_id':identifier}

    def capabilities(self):
        missing=dependency_problem()
        problem=missing or fine_problem(self.root)
        return {'standard':not missing,'standard_error':missing,'fine':problem is None,'fine_error':problem}

    def start(self, stream, length, filename, quality='standard'):
        if quality not in ('standard','fine'): raise ValueError('分轨模式无效')
        if quality=='fine' and (problem:=fine_problem(self.root)): raise ValueError(problem)
        if not isinstance(length,int) or not 0<length<=MAX_BYTES: raise ValueError('音频文件需大于 0 且不超过 150 MB')
        filename=str(filename or '').replace('\\','/').split('/')[-1].strip()
        extension=Path(filename).suffix.lower()
        if extension not in EXTENSIONS: raise ValueError('请上传 MP3、WAV、FLAC 或 M4A 格式的音频')
        stem=''.join(c for c in filename[:-len(extension)] if c.isprintable()).strip()
        filename=(stem[:180-len(extension)] or 'audio')+filename[-len(extension):]
        if (problem:=dependency_problem()): raise ValueError(problem)
        with self.lock:
            for f in self.directory.glob('*/state.json'):
                try:
                    state=self.read(f.parent.name)
                    if state.get('status') in ('queued','processing'): raise ValueError('已有音频正在分轨，请等待完成')
                except (OSError, json.JSONDecodeError): continue
            identifier=str(uuid.uuid4()); folder=self.directory/identifier; folder.mkdir()
            source=folder/('source'+extension)
            try:
                remaining=length
                with source.open('xb') as output:
                    while remaining:
                        chunk=stream.read(min(1024*1024,remaining))
                        if not chunk: raise ValueError('文件上传不完整，请重新上传')
                        output.write(chunk); remaining-=len(chunk)
                with source.open('rb') as f: head=f.read(16)
                if not ((extension=='.wav' and len(head)>=12 and head[:4] in (b'RIFF',b'RF64') and head[8:12]==b'WAVE') or
                        (extension=='.flac' and head[:4]==b'fLaC') or
                        (extension=='.m4a' and len(head)>=12 and head[4:8]==b'ftyp') or
                        (extension=='.mp3' and (head[:3]==b'ID3' or len(head)>=2 and head[0]==255 and head[1]&224==224))):
                    raise ValueError('文件内容与音频格式不符，请检查后重新上传')
                state={'id':identifier,'filename':filename,'extension':extension,'quality':quality,
                       'model':'htdemucs_ft' if quality=='fine' else 'htdemucs',
                       'status':'queued','error':None,'created_at':time.time()}
                save_json(folder/'state.json',state)
                flags=getattr(subprocess,'CREATE_NO_WINDOW',0)
                with (folder/'worker.log').open('ab') as log:
                    child=subprocess.Popen([sys.executable,str(Path(__file__).resolve()),'--root',str(self.root),'--worker',identifier],stdout=log,stderr=subprocess.STDOUT,creationflags=flags)
                self.children.append(child)
                # The worker owns later writes; avoid overwriting its state after spawning.
                return self.public(state)
            except Exception:
                shutil.rmtree(folder,ignore_errors=True); raise

def worker(root, identifier):
    if not valid_id(identifier): raise ValueError('无效任务')
    folder=Path(root)/'.local'/'stem-split-jobs'/identifier
    state=json.loads((folder/'state.json').read_text(encoding='utf-8'))
    def update(status, **fields):
        state.update(status=status,**fields); save_json(folder/'state.json',state)
    try:
        update('processing',pid=os.getpid())
        source=folder/('source'+state['extension']); decoded=folder/'decoded.wav'
        # Whitelist local file/pipe only, decode no more than 601 seconds and reject longer input.
        result=subprocess.run([str(media_binary('ffmpeg')),'-nostdin','-y','-v','error','-protocol_whitelist','file,pipe','-i',str(source),'-vn','-t',str(MAX_SECONDS+1),'-ar','44100','-ac','2','-c:a','pcm_s16le',str(decoded)],capture_output=True,timeout=300)
        if result.returncode or not decoded.is_file(): raise ValueError('音频无法解码，请检查文件')
        import soundfile as sf
        info=sf.info(str(decoded))
        if info.frames<=0: raise ValueError('音频为空，请检查文件')
        if info.frames/info.samplerate>MAX_SECONDS: raise ValueError('音频时长不能超过 10 分钟')
        output=folder/'output'; output.mkdir()
        quality=state.get('quality','standard')
        if quality not in ('standard','fine'): raise ValueError('分轨模式无效')
        if quality=='fine' and (problem:=fine_problem(root)): raise ValueError(problem)
        command=[sys.executable,str(Path(__file__).resolve().parent/'prepare.py'),'--source',str(decoded),'--output',str(output),'--title='+state['filename'],'--project-id',identifier]
        if quality=='fine': command+=['--model','htdemucs_ft','--repo',str(fine_repo(root))]
        result=subprocess.run(command,stdout=sys.stdout,stderr=subprocess.STDOUT,timeout=7200 if quality=='fine' else 1200,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        if result.returncode: raise RuntimeError('分轨处理失败，请检查模型与依赖后重试')
        if not all((output/(name+'.wav')).is_file() for name in LABELS): raise RuntimeError('分轨结果不完整，请重试')
        report=json.loads(read_json_text(output/'preparation.json'))
        update('ready',finished_at=time.time(),processing_seconds=report.get('separation_seconds'))
    except Exception as exc:
        update('error',error=(str(exc) if isinstance(exc,(ValueError,RuntimeError)) else '分轨处理失败，请重试')[:300],finished_at=time.time())

if __name__=='__main__':
    p=argparse.ArgumentParser(); p.add_argument('--root',required=True); p.add_argument('--worker',required=True); args=p.parse_args(); worker(args.root,args.worker)
