import { describe, expect, it } from 'vitest';
import { bandOf, newExam, scoreOf, type Result } from '../src/core/model';
import { namesFromRows, namesFromText } from '../src/core/names';
import { analyse } from '../src/core/stats';
import { readXlsx, writeXlsx } from '../src/core/xlsx';

const exam = newExam({
  questions: [
    { options: 4, weight: 2 },
    { options: 4, weight: 1 },
    { options: 2, tf: true, weight: 1 },
    { options: 4, weight: 1, void: true },
  ],
  keys: [[0b0001, 0b0110, 0b10, 0]],
  writtenMax: 5,
});
const result = (answers: number[], p: Partial<Result> = {}): Result => ({
  id: Math.random().toString(36), exam: exam.uid, student: 1, version: 0, answers, marks: answers.map(() => 'ok'), written: null, checked: [], at: 0, ...p,
});

describe('scoring', () => {
  it('handles weights, several accepted answers, cancelled questions and the written part', () => {
    expect(scoreOf(exam, result([1, 2, 2, 0]))).toMatchObject({ choice: 5, total: 5, max: 10, pending: true });
    expect(scoreOf(exam, result([1, 4, 1, 8], { written: 3.5 }))).toMatchObject({ choice: 4, total: 7.5, percent: 75, pending: false });
  });

  it('gives nothing for two filled bubbles, even when both are accepted', () => {
    expect(scoreOf(exam, result([3, 6, 3, 0])).choice).toBe(1);
  });

  it('never lets the written part exceed its maximum', () => {
    expect(scoreOf(exam, result([0, 0, 0, 0], { written: 40 })).written).toBe(5);
  });

  it('uses the Omani grade bands', () => {
    expect([100, 90, 89.9, 80, 65, 64.99, 50, 49, 0].map(bandOf)).toEqual([0, 0, 1, 1, 2, 3, 3, 4, 4]);
  });
});

describe('analysis', () => {
  const e = newExam({ questions: Array.from({ length: 6 }, () => ({ options: 4, weight: 1 })), keys: [[1, 1, 1, 1, 1, 2]] });
  // Students get steadily weaker; question 5 has a tempting wrong option, and
  // question 6 has the wrong key: everyone picked the first option.
  const group = Array.from({ length: 12 }, (_, i) => result([1, i < 10 ? 1 : 2, i < 8 ? 1 : 4, i < 6 ? 1 : 2, i < 4 ? 1 : 8, 1]));
  const s = analyse(e, group);

  it('describes the class', () => {
    expect(s.n).toBe(12);
    expect(s.max).toBe(5);
    expect(s.min).toBe(1);
    expect(s.mean).toBeCloseTo((12 + 10 + 8 + 6 + 4) / 12, 6);
    expect(s.histogram.reduce((a, b) => a + b)).toBe(12);
    expect(s.bands.reduce((a, b) => a + b)).toBe(12);
    expect(s.reliability).toBeGreaterThan(0.6);
  });

  it('spots a wrong key and a common mistake', () => {
    expect(s.items[5]).toMatchObject({ verdict: 'key', lure: 0, right: 0 });
    expect(s.items[4]).toMatchObject({ verdict: 'misconception', lure: 3 });
    expect(s.items[0].verdict).toBe('easy');
    expect(s.items[2].power).toBeGreaterThan(0.3);
  });

  it('stays quiet about small groups', () => {
    const few = analyse(e, group.slice(0, 4));
    expect(few.reliability).toBeNull();
    expect(few.items.every((i) => i.verdict === 'fine' && i.power === null)).toBe(true);
  });

  it('survives an empty exam', () => {
    expect(analyse(e, [])).toMatchObject({ n: 0, mean: 0, median: 0, passed: 0, items: [] });
  });
});

describe('class lists', () => {
  it('finds the name column in a school register', () => {
    const rows = [
      ['مدرسة المستقبل للتعليم الأساسي', '', '', ''],
      ['كشف درجات الصف الخامس', '', '', ''],
      ['م', 'الرقم المدني', 'إسم الطالب', 'المجموع'],
      ['1', '12345678', 'أحمد سالم علي الحارثي', '90'],
      ['2', '12345679', 'عبد الله بن خميس البلوشي', '85'],
      ['3', '12345680', 'يوســف  ناصر الكعبي', '77'],
      ['', '', 'المتوسط العام', '84'],
    ];
    expect(namesFromRows(rows)).toEqual(['أحمد سالم علي الحارثي', 'عبد الله بن خميس البلوشي', 'يوسف ناصر الكعبي']);
  });

  it('accepts pasted lists, numbered or not', () => {
    expect(namesFromText('1- أحمد سالم\n٢. سعيد خلفان\n\nليلى')).toEqual(['أحمد سالم', 'سعيد خلفان', 'ليلى']);
    expect(namesFromText('No\tName\n1\tSara Ahmed\n2\tOmar Said')).toEqual(['Sara Ahmed', 'Omar Said']);
  });
});

describe('xlsx', () => {
  it('reads back what it writes', () => {
    const file = writeXlsx([
      { name: 'النتائج: 5/1', rtl: true, freeze: 1, widths: [5, 30], rows: [['م', { v: 'الاسم', tone: 'head' }], [1, 'أحمد & <سالم> "أ"'], [2.5, null]] },
      { name: 'النتائج: 5/1', rows: [[{ v: 0.5, format: 'percent' }]] },
    ]);
    const back = readXlsx(file);
    expect(back[0].rows).toEqual([['م', 'الاسم'], ['1', 'أحمد & <سالم> "أ"'], ['2.5', '']]);
    expect(back[1].rows).toEqual([['0.5']]);
    expect(new Set(back.map((s) => s.name)).size).toBe(2);
  });
});
