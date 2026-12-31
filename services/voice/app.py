import re, threading
import numpy as np
from decimal import Decimal
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from engine import parse
from faster_whisper import WhisperModel
app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None)
model=WhisperModel('/small',device='cpu',compute_type='int8',cpu_threads=2)
lock=threading.Lock()

@app.get('/health')
def health():
    return {'ready': True}

class Transcript(BaseModel):
    text:str=Field(min_length=1,max_length=500)

@app.post('/parse')
def extract(data:Transcript):
    t=re.sub(r'^quote,\s+', 'Quote ',data.text.strip(),flags=re.I)
    t=re.sub(r"^(Quote [^,]+), for ",r"\1 for ",t,flags=re.I)
    if re.search(r"\brange\b",t,re.I):
        return dict(route="clarify",customer=None,items=[],confirm="",reason="Check the amount, currency and whether the price is per item. Edit the transcript before retrying.")
    notes=[]
    def amount(m):
        n=m[1]
        if re.fullmatch(r'[1-9]\d{0,2}(?:,\d{3})+(?:\.\d{2})?',n):
            notes.append('Confirm '+n+' means R'+n.replace(',','')+'.')
            return 'R'+n.replace(',','')
        if re.fullmatch(r'(?:\d+|\d{1,3}(?: \d{3})+)(?:[.,]\d{2})?',n):
            return 'R'+n
        return m[0]
    t=re.sub(r'(?<!\S)(\d+(?:[., ]\d+)*) rand\b',amount,t,flags=re.I)
    t=re.sub(r'(?<=[a-z])-rand\b',' rand',t,flags=re.I)
    if re.search(r'\b(?:hundred|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|one|two|three|four|five|six|seven|eight|nine)[ -]ran each[.]?$',t,re.I):
        t=re.sub(r'[ -]ran each[.]?$',' rand each',t,flags=re.I)
        notes.append('Heard “ran”. Confirm the currency and price.')
    if re.match(r'^(?:labour|transport|delivery|installation|fitting|call-out fee) (?:at )?R\d',t,re.I):
        t='Make a quote for '+t
    t=t.rstrip(' .')
    if re.fullmatch(r"quote [^,]+ for (?:one|1) [a-z -]+ at R[\d,. ]+",t,re.I):
        t+=' each'
    price=r'R(\d{1,7}(?:[.,]\d{2})?)'
    m=re.fullmatch(r"([a-z][a-z '-]{1,44}?(?:, labour)?), "+price+
                   r"(?:(?: and (\d{1,2}) cents?)|(?:, sorry[,]? I meant "+price+r"))?",t,re.I)
    if m and not re.search(r'\b(?:not|cancel|remove|less|discount|vat|or|per|each|deposit|paid|instead|ignore|maybe|minus|plus|two|three|four|five|six|seven|eight|nine|ten)\b',m[1],re.I):
        label,initial,cents,correction=m.groups()
        if cents and not initial.isdigit():
            return dict(route='manual',customer=None,items=[],confirm='')
        amount_value=Decimal((correction or initial).replace(',','.'))
        if cents:amount_value+=Decimal(cents)/100
        notes=[]
        if correction:notes.append(f'Replace R{initial} with R{correction}?')
        notes.append('Confirm one combined job at the displayed price. Check the wording and add the customer.')
        return dict(route='clarify',customer=None,items=[dict(description=label,quantity=1,unit_price=format(amount_value,'.2f'))],confirm=' '.join(notes))
    # A speech recogniser may insert a serial comma before the last fee.
    t=re.sub(r',\s+and\s+(?=(?:labour|transport|installation|delivery|fitting|call-out fee) (?:at )?R\d)',', ',t,flags=re.I)
    route,d=parse(t)
    return dict(route=route,blocked=(route!="python" and not t.lower().startswith("make a quote for ")),customer=d['customer'],items=d['items'],confirm=' '.join(notes) if d['items'] else '')

def transcribe(data,rate):
    if not 8000<=rate<=96000 or len(data)%2 or len(data)<rate//2:
        raise HTTPException(400,'Audio too short or incomplete. Speak for at least two seconds.')
    if len(data)>rate*70:raise HTTPException(400,'Limit recordings to 30 seconds.')
    audio=np.frombuffer(data,dtype='<i2').astype(np.float32)/32768
    if np.max(np.abs(audio))<0.003:raise HTTPException(400,'Input is nearly silent. Check microphone volume.')
    if rate!=16000:
        audio=np.interp(np.arange(0,len(audio),rate/16000),np.arange(len(audio)),audio).astype(np.float32)
    if not lock.acquire(blocking=False):
        raise HTTPException(429,'Busy')
    try:
        segments,_=model.transcribe(audio,language='en',beam_size=1,vad_filter=False,
            initial_prompt='South African quotations in rand (ZAR). Quote, customer, quantity, unit price, each, labour, transport, installation, website, taps.')
        return {'text':' '.join(s.text.strip() for s in segments)}
    finally:
        lock.release()

@app.post('/listen')
async def listen(request:Request):
    if request.headers.get('x-voice')!='pcm':raise HTTPException(400,'Refresh the page with Ctrl+Shift+R.')
    try:rate=int(request.headers.get('x-rate',''))
    except ValueError:raise HTTPException(400,'No audio sample rate.')
    data=bytearray()
    async for block in request.stream():
        if len(data)+len(block)>6800000:raise HTTPException(413,'Recording too large.')
        data.extend(block)
    return await run_in_threadpool(transcribe,data,rate)
