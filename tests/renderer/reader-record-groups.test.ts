import { expect, it } from "vitest";
import type { ReadingRecord } from "../../src/shared/reading-records.js";
import { groupAnnotations, recordAnchorKey, recordsForExport } from "../../src/renderer/src/features/reader/reading-record-groups.js";
import { formatRecordsMarkdown } from "../../src/renderer/src/features/reader/reading-record-export.js";

const record: ReadingRecord = {
  id:"one",kind:"highlight",bookId:"book",bookTitle:"小说",author:null,text:"同一句原文",note:"",color:"cyan",enabled:false,pinned:false,excerpt:"",sourceUrl:"",createdAt:"2026-11-24",updatedAt:"2026-11-24",
  location:{locatorVersion:1,format:"txt",sourceRevision:"rev",primary:{kind:"txt",chapterId:"c",characterOffset:12},progression:{resource:.2},text:{exact:"同一句原文",prefix:"",suffix:""}},
};

it("groups old highlight/note duplicates without losing old thoughts in an export",()=>{
  const old={...record,id:"old",kind:"note" as const,note:"以前的想法",updatedAt:"2026-11-23"};
  const current={...record,id:"current",kind:"note" as const,note:"今天重新理解了这一段"};
  const source=[record,old,current];
  const groups=groupAnnotations(source);
  expect(groups).toHaveLength(1);
  expect(groups[0].record.id).toBe("current");
  const exported=recordsForExport(groups);
  expect(exported.map(item=>item.id).sort()).toEqual(source.map(item=>item.id).sort());
  const markdown=formatRecordsMarkdown(exported,"小说");
  expect(markdown).toContain("以前的想法");
  expect(markdown).toContain("今天重新理解了这一段");
});

it("distinguishes editions and selection endpoints while ignoring viewport progress",()=>{
  expect(recordAnchorKey(record)).toBe(recordAnchorKey({...record,location:{...record.location!,progression:{resource:.8}}}));
  expect(recordAnchorKey(record)).not.toBe(recordAnchorKey({...record,location:{...record.location!,sourceRevision:"other"}}));
  expect(recordAnchorKey(record)).not.toBe(recordAnchorKey({...record,endLocation:record.location}));
});


it("keeps an explicit newer clear as current while preserving the old thought in history",()=>{
  const cleared={...record,kind:"highlight" as const,note:"",updatedAt:"2026-11-25"};
  const old={...record,id:"old-thought",kind:"note" as const,note:"不应自动复活的旧想法",updatedAt:"2026-11-24"};
  const group=groupAnnotations([old,cleared])[0];
  expect(group.record.id).toBe(cleared.id);
  expect(group.record.note).toBe("");
  expect(group.previous[0].note).toBe(old.note);
});
