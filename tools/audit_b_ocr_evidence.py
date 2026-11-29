#!/usr/bin/env python3
"""Evidence collector for *manual* visual verification of all registered AP B answers.

Runs as a 19-job matrix in GitHub Actions. It does NOT mark any item verified:
OCR is an aid to locating exact prompts in official paper scans, not a substitute
for human/model inspection. Metadata changes require an explicit separate review.
"""
import argparse
import json
import re
import unicodedata
from pathlib import Path
from PIL import Image, ImageOps, ImageEnhance
import pytesseract
ROOT = Path(__file__).resolve().parents[1]

def ocr(path):
    im = Image.open(path).convert('L')
    # Resize only to a legible 1400px width to keep the CI batch inexpensive.
    if im.width < 1400:
        im = im.resize((1400,round(im.height*1400/im.width)))
    elif im.width>1800:
        im.thumbnail((1800,4000))
    im = ImageOps.autocontrast(im,cutoff=1)
    text = pytesseract.image_to_string(im,lang='jpn+eng',config='--psm 6')
    return unicodedata.normalize('NFKC',text).replace('\u3000',' ')

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--session',required=True);args=ap.parse_args()
    ss=args.session
    exam=json.loads((ROOT/'sets'/f'b-{ss}.json').read_text(encoding='utf8'))
    meta=json.loads((ROOT/'sets'/f'b-meta-{ss}.json').read_text(encoding='utf8'))
    assert exam['id']==meta['setId']=='ap-b-'+ss
    report={'schemaVersion':'ap-b-ocr-evidence-v1', 'session':ss,
            'status':'OCR_DIAGNOSTIC_ONLY_NOT_VISUALLY_VERIFIED', 'questions':[]}
    for q in exam['questions']:
        fieldData=meta['questions'][str(q['number'])]
        pages=q['content']
        assert pages and all(z['type']=='image' for z in pages)
        # Last 2 pages normally contain the big question's 設問 list. Some sheets
        # have more than two question pages; the visual reviewer still checks all.
        selected=pages[-min(3,len(pages)):]
        extracts=[]
        for z in selected:
            path=ROOT/z['src']
            assert path.exists(),path
            text=ocr(path)
            extracts.append({'image':z['src'], 'text':text,
               'questionMarkers':re.findall(r'設問\s*[0-9０-９]{1,2}',text),
               'characterLimits':re.findall(r'([0-9０-９]{1,4})\s*字\s*以内',text),
               'mentionsAllChoices':('全て' in text or 'すべて' in text),
               'mentionsChoice':('解答群' in text),
               'mentionsNumeric':('数値' in text or '数字' in text)})
        report['questions'].append({'number':q['number'],'title':q['title'],
           'imageCount':len(pages),'allImages':[z['src'] for z in pages],
           'ocrPages':extracts, 'metadata':{
              'completeGroups':fieldData['completeGroups'],
              'fields':[{'id':f['id'],'label':f['label'],'type':f['type'],
                         'maxLength':f.get('maxLength'),
                         'maxLengthVerified':f.get('maxLengthVerified'),
                         'verified':f.get('verified'),
                         'correct':f.get('correct'),
                         'reference':f.get('reference'),
                         'options':f.get('options'),
                         'parent':f.get('parent'),
                         'reviewedSource':f.get('reviewedSource')}
                    for f in fieldData['fields']]},
           'visualStatus':'NOT_REVIEWED'})
        print('OCR',ss,'question',q['number'],'last pages',len(extracts),
              'question markers',sum(len(p['questionMarkers']) for p in extracts),
              'limits',sum(len(p['characterLimits']) for p in extracts),flush=True)
    assert len(report['questions'])==11
    dest=ROOT/'audit'/'ocr';dest.mkdir(parents=True,exist_ok=True)
    (dest/(ss+'.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    print('DONE',ss, '11 big questions')
if __name__=='__main__':main()