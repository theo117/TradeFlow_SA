"""Offline checks with simulated inference. Requires fastapi, numpy and httpx."""
import sys,types
def stub(audio,**kw):
    assert len(audio)==16000
    return [types.SimpleNamespace(text="2 taps at R350 each")],None
sys.modules["faster_whisper"]=types.SimpleNamespace(WhisperModel=lambda *a,**kw:types.SimpleNamespace(transcribe=stub))
from fastapi.testclient import TestClient
from app import app
client=TestClient(app)
def extract(text):
    return client.post('/parse',json={'text':text}).json()
if __name__=='__main__':
    res=extract('Quote John Smith for two taps at 350 rand each, labour 600 rand, and transport 150 rand.')
    assert sum(float(i['unit_price'])*i['quantity'] for i in res['items'])==1450
    assert extract('Make a quote for 2 or 3 taps at R350 each')['items'][0]['quantity'] is None
    assert extract('Make a quote for 2 taps at R350 each, labour R600')['items'][1]['description']=='labour'
    h={'x-voice':'pcm','x-rate':'48000'}
    assert client.post('/listen',headers=h,content=b'\x00\x01'*48000).json()['text']==stub([0]*16000)[0][0].text
    assert client.post('/listen',headers=h,content=bytes(96000)).status_code==400
    print('Passed')
