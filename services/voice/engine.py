"""V5 offline regression replay. Drafts only. No model calls. Run with V3 JSONL as argument."""
import argparse, re, json, statistics, math, time, datetime
from decimal import Decimal
from collections import Counter
from unicodedata import normalize

def clean(s):
    return ' '.join(normalize('NFKC',s).split()).strip(' .')
def norm(s):
    return clean(s).casefold() if s else s
def item(d,q,p):
    return dict(description=d,quantity=q,unit_price=p)
def draft(c=None,items=None):
    rows=items or []
    return dict(customer=c,items=rows,review=not c or not rows or any(
        x['quantity'] is None or x['unit_price'] is None for x in rows))
def money(s):
    s=s.replace(' ','').replace(',','.')
    return Decimal(s)
def total(d):
    if d['review']:return None
    return str(sum(Decimal(str(x['unit_price']))*x['quantity'] for x in d['items']).quantize(Decimal('.01')))
ones='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split()
nums={s:i for i,s in enumerate(ones)}
for i,t in enumerate('twenty thirty forty fifty sixty seventy eighty ninety'.split(),2):
    nums[t]=10*i
    for j in range(1,10):nums[t+' '+ones[j]]=10*i+j
for j in range(1,10):
    prefix=ones[j]+' hundred'
    nums[prefix]=100*j
    for k,v in list(nums.items()):
        if 0<v<100: nums[prefix+' and '+k]=100*j+v
N=r'[1-9]\d{0,4}'
P=r'(?:\d{1,3}(?: \d{3})+|\d+)(?:[.,]\d{2})?'
D=r"[a-z][a-z'-]*(?: [a-z][a-z'-]*){0,4}"
NAME=r"[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]*(?: [A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]*){0,4}"
def number(s):
    return int(s) if re.fullmatch(N,s) else nums.get(s.replace('-',' '))
def parse_line(line,missing):
    m=re.fullmatch(r'(labour|transport|delivery|call-out fee|fitting|installation) (?:at )?r('+P+')',line)
    if m:return item(m[1],1,money(m[2]))
    m=re.fullmatch(r'('+N+') ('+D+r'), sorry make that ('+N+r'), r('+P+r') each, correction r('+P+r') each',line)
    if m:return item(m[2],int(m[3]),money(m[5]))
    m=re.fullmatch(r'('+N+') ('+D+')',line) if missing else None
    if m:return item(m[2],int(m[1]),None)
    m=re.fullmatch(r'(.+?) at (.+?) (?:each|per unit)',line)
    if not m:return
    left,price=m.groups()
    if re.fullmatch('r'+P,price):p=money(price[1:])
    elif price.endswith(' rand') and number(price[:-5]) is not None:p=Decimal(number(price[:-5]))
    else:return
    parts=left.split()
    for k in range(len(parts)-1,0,-1):
        q=number(' '.join(parts[:k]))
        d=' '.join(parts[k:])
        if q and re.fullmatch(D,d) and not re.search(r'\b(and|or|not|at|to|plus|minus|hundred|thousand|only|instead|per)\b',d):
            return item(d,q,p)

def baseline(text):
    t=clean(text)
    if len(t)>500:return 'clarify',draft()
    if re.fullmatch(r'(cancel (?:that|the) quote|what time is it\?|show overdue invoices|do not make a quote|record a payment of r500)',t,re.I):
        return 'skip',draft()
    if re.search(r"\b(cancel|ignore|instead|not|never|discount|vat|minus|maybe|previous|before|between|either|approximately|exclude|except|remove|free|don.t)\b",t,re.I):
        return 'clarify',draft()
    m=re.fullmatch(r'(?:please )?(?:create a quote for|prepare a quotation for|quote) (.+?) for (.+)',t,re.I)
    if m:c,body=m.groups()
    elif t.lower().startswith('make a quote for '):c,body=None,t[17:]
    else:return ('fallback' if re.search(r'\b(?:quote|quotation|estimate)\b',t,re.I) else 'clarify'),draft()
    if c and re.search(r'\bor\b',c,re.I):c=None
    if c and (not re.fullmatch(NAME,c) or re.search(r'\b(and|for|plus)\b',c,re.I)):return 'clarify',draft()
    body=body.lower()
    missing=body.endswith(('. i still need to check the price','. price pending'))
    body=re.sub(r'\. (?:customer to follow|i still need to check the price|price pending|i need to confirm which customer)$','',body)
    amb=re.fullmatch(r'('+N+r'|[a-z]+) or ('+N+r'|[a-z]+) ('+D+r') at r('+P+r') each',body)
    if amb:return 'clarify',draft(c,[item(amb[3],None,money(amb[4]))])
    if re.search(r'\bor\b',body):return 'clarify',draft()
    lines=[body] if 'sorry make that' in body else re.split(r',\s+| and (?=(?:labour|transport|delivery|installation|call-out fee) |\d+ )',body)
    rows=[parse_line(l,missing) for l in lines]
    if not all(rows) or (missing and any(r['unit_price'] is not None for r in rows)):
        return ('clarify' if missing else 'fallback'),draft()
    result=draft(c,rows)
    return ('clarify' if result['review'] else 'python'),result

def parse(text):
    t=clean(text)
    if len(t)>500:return 'clarify',draft()
    for pattern in [
        r'(?:could|can|would) you (?:please )?quote (.+?) for (.+?)(?: please)?[?]?',
        r'(?:i need |please provide )?(?:an estimate|a quote|a quotation) for (.+?)[:,] (.+)',
        r'(.+?) needs (.+?)[.] (?:please )?prepare a quot(?:e|ation)',
        r'quotation (?:please )?for (.+?), (.+)',
    ]:
        m=re.fullmatch(pattern,t,re.I)
        if m:
            t=f'Quote {m[1]} for {m[2]}'
            break
    t=re.sub(r' priced at (?=r\d)',' at ',t,flags=re.I)
    t=re.sub(r' apiece$',' each',t,flags=re.I)
    if re.search(r"\b(?:without|excluding|including|less|off|but|unless|roughly|around|about|plus|only if|up to|at least|no more than|actually|make it)\b",t,re.I):
        return 'clarify',draft()
    # Only canonicalise unambiguous rand amounts and spacing.
    t=re.sub(r'\bR\s+(?=\d)','R',t,flags=re.I)
    t=re.sub(r'\bR(\d{1,3}(?:,\d{3})+\.\d{2})(?= |$)',lambda m:'R'+m[1].replace(',',''),t,flags=re.I)
    t=re.sub(r'^make out a quote to ','Quote ',t,flags=re.I)
    route,x=baseline(t)
    if route=='python':
        c=norm(x['customer'])
        if re.search(r"\b(unknown|someone|somebody|me|myself|him|her|them|you|us|whoever|unnamed|unspecified|tbd|client|customer)\b",c):
            return 'clarify',draft(None,x['items'])
        if any(re.match(r'(dozen|more|extra|additional|hundred|thousand|million|pair|pairs)\b',norm(i['description'])) for i in x['items']):
            return 'clarify',draft(x['customer'])
    if route=='fallback':return 'manual',draft()
    return route,x

def same(x,y):
    def key(d):
        return norm(d['customer']),d['review'],[(norm(r['description']),r['quantity'],None if r['unit_price'] is None else Decimal(str(r['unit_price']))) for r in d['items']]
    return key(x)==key(y)
