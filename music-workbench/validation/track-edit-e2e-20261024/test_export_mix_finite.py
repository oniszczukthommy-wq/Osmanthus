"""Exercise the real mix exporter without starting a server or touching data."""
import ast,hashlib,json,os,tempfile,time,unittest,uuid
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
import numpy as np
import soundfile as sf

class ExportMixFiniteTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.output=Path(self.temp.name)
        tree=ast.parse(Path(__file__).with_name('server.py').read_text(encoding='utf-8'))
        fn=next(node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name=='export_audio')
        self.mix=np.full((100,2),.1,dtype='float32')
        snapshot=SimpleNamespace(mix=lambda:self.mix, fingerprint=lambda:'a'*64,
          state={'id':str(uuid.uuid4()),'revision':0,'tracks':{}},meta={},sr=44100)
        scope={'np':np,'sf':sf,'os':os,'uuid':uuid,'hashlib':hashlib,'json':json,'time':time,
          'LOCK':nullcontext(),'PROJECT':SimpleNamespace(audio_snapshot=lambda:snapshot),
          'check_context':lambda body:None,'export_directory':lambda identifier:self.output}
        exec(compile(ast.Module(body=[fn],type_ignores=[]),'server_export','exec'),scope)
        self.export=scope['export_audio']

    def tearDown(self):self.temp.cleanup()

    def test_rejects_nonfinite_without_leaving_file(self):
        for sample in (np.nan,np.inf,-np.inf):
            for kind in ('wav','mp3'):
                with self.subTest(sample=sample,format=kind):
                    self.mix[0,0]=sample
                    with self.assertRaisesRegex(ValueError,'无效音频数据'):
                        self.export({'format':kind},time.perf_counter())
                    self.assertEqual(list(self.output.iterdir()),[])

    def test_valid_mix_is_exported(self):
        result=self.export({'format':'wav'},time.perf_counter())
        self.assertTrue((self.output/result['filename']).is_file())
        self.assertTrue(np.isfinite(result['peak']))

if __name__=='__main__':unittest.main()
