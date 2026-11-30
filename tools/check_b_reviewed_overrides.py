#!/usr/bin/env python3
"""QA provenance for Subject B's answer-format metadata.

Checks all 19 source books against generated metadata, confirms manually vetted
field corrections are present, and prevents unreviewed exact grading in older
18 sessions. This does not replace visual checking of all 209 original scans.
"""
from pathlib import Path
import json
import sys
ROOT=Path(__file__).resolve().parents[1]

def read(path):return json.loads((ROOT/path).read_text(encoding='utf-8'))

def main():
    manifest=read('sets/b-index.json')
    manual=read('sets/b-reviewed-overrides.json')
    assert len(manifest)==19
    assert manual['schemaVersion']=='ap-b-reviewed-overrides-v1'
    total={'sessions':0,'bigQuestions':0,'fields':0,'reviewed':0,'verifiedType':0,'verifiedLimits':0,'exact':0,'fallbackGroups':0,'provisional':0}
    for e in manifest:
        bank=read(e['file']);meta=read(e['metadataFile']);sid=bank['id']
        assert sid==meta['setId']==e['id']
        assert [q['number'] for q in bank['questions']]==list(range(1,12))
        total['sessions']+=1
        reviewed=manual['sessions'].get(sid,{})
        expectedReview=sum(len(v) for v in reviewed.values())+sum(len(children) for splits in manual.get('fieldSplits',{}).get(sid,{}).values() for children in splits.values())
        gotReview=0
        for q in bank['questions']:
            original={f['id']:f for f in q['fields']}
            spec=meta['questions'][str(q['number'])]
            complete=set(spec['completeGroups'])
            assert complete <= set(original),sid
            covered=set()
            byid={}
            for f in spec['fields']:
                assert f['parent'] in original and f['parent'] in complete,(sid,q['number'],f['id'])
                assert f['id'] not in byid,(sid,q['number'],f['id'])
                byid[f['id']]=f;covered.add(f['parent'])
                total['fields']+=1
                if f.get('reviewedSource'):
                    gotReview+=1;total['reviewed']+=1
                    if f.get('verified'):total['verifiedType']+=1
                    if f.get('maxLengthVerified'):total['verifiedLimits']+=1
                elif sid!='ap-b-2025-spring':
                    assert f.get('grading')=='llm' and f.get('verified') is False and f.get('maxLengthVerified') is False,(sid,q['number'],f['id'])
                    total['provisional']+=1
                if f.get('grading')=='exact':
                    assert f.get('verified') is True and f.get('correct')
                    assert sid=='ap-b-2025-spring' or f.get('reviewedSource')
                    assert f['type'] in ('single','multi','dropdown','word')
                    total['exact']+=1
                if f['type'] in ('single','multi','dropdown'):
                    assert len(f.get('options',[]))>=2
                    if f.get('grading')=='exact':assert set(f['correct'])<=set(f['options'])
                if f.get('maxLengthVerified'):assert 1<=f['maxLength']<=1000
            assert complete==covered
            total['fallbackGroups']+=len(set(original)-complete)
            for fieldId,changes in reviewed.get(str(q['number']),{}).items():
                assert fieldId in byid,(sid,q['number'],fieldId)
                f=byid[fieldId]
                assert f.get('reviewedSource')
                for prop,value in changes.items():
                    assert f.get(prop)==value,(sid,q['number'],fieldId,prop,f.get(prop),value)
            for replacedId,children in manual.get('fieldSplits',{}).get(sid,{}).get(str(q['number']),{}).items():
                assert replacedId not in byid,(sid,q['number'],replacedId)
                assert len(children)>=2
                for child in children:
                    assert child['id'] in byid
                    target=byid[child['id']]
                    assert target.get('reviewedSource')
                    for prop,value in child.items():
                        assert target.get(prop)==value,(sid,q['number'],child['id'],prop)
            total['bigQuestions']+=1
        assert gotReview==expectedReview,(sid,gotReview,expectedReview)
    assert total['bigQuestions']==209
    assert total['reviewed']==sum(len(v) for s in manual['sessions'].values() for v in s.values())+sum(len(children) for blocks in manual.get('fieldSplits',{}).values() for splits in blocks.values() for children in splits.values())
    # Archived 19-paper baseline after 2026-11-30 source-instruction review.
    assert total['reviewed']==total['fields'], 'Archived field lacks source provenance'
    assert total['verifiedType']==total['fields'], 'Archived field format review regressed'
    print('QA COMPLETE',json.dumps(total,ensure_ascii=False))
    print('NOTE: structural validation is NOT a full visual review of all question scans')

if __name__=='__main__':main()