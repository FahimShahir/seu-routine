/**
 * tier1_features/exam_routine_ingestion.test.js
 * Feature Tests for Final Exam Routine Ingestion & Countdowns (Requirement R3, R4)
 */

const fs = require('fs');
const path = require('path');
const { describe, it, beforeEach, afterEach, expect } = require('../harness/test_framework');
const { createApp } = require('../harness/app_env');

const multilineFixture = fs.readFileSync(path.resolve(__dirname, '../fixtures/ums_multiline.txt'), 'utf8');
const validJsonFixture = fs.readFileSync(path.resolve(__dirname, '../fixtures/exam_schedule_valid.json'), 'utf8');
const coeTextFixture = fs.readFileSync(path.resolve(__dirname, '../fixtures/exam_schedule_coe.txt'), 'utf8');
const tableTextFixture = fs.readFileSync(path.resolve(__dirname, '../fixtures/exam_schedule_table.txt'), 'utf8');
const malformedTextFixture = fs.readFileSync(path.resolve(__dirname, '../fixtures/exam_schedule_malformed.txt'), 'utf8');

describe('Tier 1: Feature 10 - Final Exam Routine Ingestion & Countdowns', () => {
  let app;

  beforeEach(() => {
    app = createApp();
    app.pasteAndImportUms(multilineFixture, 'Fall 2026');
  });

  afterEach(() => {
    if (app) app.cleanup();
  });

  it('10.1 should parse structured JSON exam routine and normalize fields', () => {
    const registered = app.getActiveSemester().courses;
    const parsed = app.eval(`
      ExamParser.parseJson(${JSON.stringify(validJsonFixture)}, ${JSON.stringify(registered)})
    `);

    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBe(4);

    const exam1 = parsed[0];
    expect(exam1.courseCode).toMatch(/EEE447/);
    expect(exam1.date).toBe('2027-01-17');
    expect(exam1.startTime).toBe('10:00');
    expect(exam1.room).toBe('PC-422');
  });

  it('10.2 should parse official COE multi-line text notice with dates, slots, rooms, and sections', () => {
    const registered = app.getActiveSemester().courses;
    const parsed = app.eval(`
      ExamParser.parseText(${JSON.stringify(coeTextFixture)}, ${JSON.stringify(registered)})
    `);

    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBeGreaterThanOrEqual(3);

    // EEE 447 must be detected on 17/01/2027 at 10:00 in PC-422
    const eee447 = parsed.find(e => e.courseCode.includes('447'));
    expect(eee447).toBeDefined();
    expect(eee447.date).toMatch(/(2027-01-17|17\/01\/2027)/);
    expect(eee447.room).toMatch(/PC-?422/i);

    // EEE 410 must be detected on 19/01/2027 at 02:00 PM in PC-312
    const eee410 = parsed.find(e => e.courseCode.includes('410'));
    expect(eee410).toBeDefined();
    expect(eee410.room).toMatch(/PC-?312/i);
  });

  it('10.3 should parse tab-delimited table-pasted exam routine', () => {
    const registered = app.getActiveSemester().courses;
    const parsed = app.eval(`
      ExamParser.parseText(${JSON.stringify(tableTextFixture)}, ${JSON.stringify(registered)})
    `);

    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBe(3);

    expect(parsed.some(e => e.courseCode.includes('447'))).toBe(true);
    expect(parsed.some(e => e.courseCode.includes('410'))).toBe(true);
    expect(parsed.some(e => e.courseCode.includes('401'))).toBe(true);
  });

  it('10.4 should match parsed exam entries against student\'s enrolled course roster', () => {
    // Student enrolled in EEE447, EEE410, EEE442, EEE401, EEE441.
    // Notice also contains CSE101 and TEXT305 (which the student is NOT enrolled in).
    const registered = app.getActiveSemester().courses;
    const parsed = app.eval(`
      ExamParser.parseText(${JSON.stringify(coeTextFixture)}, ${JSON.stringify(registered)})
    `);

    // Matched items must be tagged isMatched: true
    const matched = parsed.filter(e => e.isMatched);
    expect(matched.length).toBeGreaterThanOrEqual(3);

    const eee447 = parsed.find(e => e.courseCode.includes('447'));
    expect(eee447.isMatched).toBe(true);

    // If un-enrolled course like TEXT 305 or CSE 101 was parsed, isMatched must be falsy
    const otherCourse = parsed.find(e => e.courseCode.includes('TEXT') || e.courseCode.includes('CSE'));
    if (otherCourse) {
      expect(Boolean(otherCourse.isMatched)).toBe(false);
    }
  });

  it('10.5 should persist schedule in ExamManager and update getNextExam countdown', () => {
    const exams = [
      {
        id: 'exam-test-1',
        courseCode: 'EEE447.1',
        courseTitle: 'Nano Electronic Devices',
        date: '2027-01-17',
        startTime: '10:00',
        endTime: '12:00',
        room: 'PC-422',
        type: 'Final'
      },
      {
        id: 'exam-test-2',
        courseCode: 'EEE401.1',
        courseTitle: 'VLSI I',
        date: '2027-01-21',
        startTime: '10:00',
        endTime: '12:00',
        room: 'PC-417',
        type: 'Final'
      }
    ];

    app.eval(`ExamManager.saveSchedule(${JSON.stringify(exams)})`);

    // Verify stored
    const stored = app.getStorage('seu_exam_schedule');
    expect(stored).not.toBeNull();

    // Reload page to verify persistence
    app.simulateReload();

    const loaded = app.eval('ExamManager.getAll()');
    expect(loaded.length).toBe(2);

    // Next exam countdown evaluated from Jan 10, 2027 10:00:00
    // Jan 10 to Jan 17 is 7 days ahead
    const now = new Date(2027, 0, 10, 10, 0, 0, 0);
    app.setMockTime(now);

    const nextExam = app.eval('ExamManager.getNextExam(new Date(2027, 0, 10, 10, 0, 0, 0))');
    expect(nextExam).toBeDefined();
    expect(nextExam).not.toBeNull();
    const exItem = nextExam.exam || nextExam;
    expect(exItem.courseCode).toMatch(/EEE447/);
    if (nextExam.countdown) {
      expect(nextExam.countdown).toMatch(/(0?7d|days)/i);
    }
  });

  it('10.6 should handle malformed text or invalid JSON gracefully without throwing fatal errors', () => {
    const registered = app.getActiveSemester().courses;

    // 1. Malformed text notice
    const textResult = app.eval(`
      ExamParser.parseText(${JSON.stringify(malformedTextFixture)}, ${JSON.stringify(registered)})
    `);
    expect(Array.isArray(textResult)).toBe(true);
    expect(textResult.length).toBe(0);

    // 2. Malformed JSON string
    const jsonResult = app.eval(`
      ExamParser.parseJson('{"broken json', ${JSON.stringify(registered)})
    `);
    expect(Array.isArray(jsonResult)).toBe(true);
    expect(jsonResult.length).toBe(0);

    // Existing app state and courses must remain intact
    expect(app.getActiveSemester().courses.length).toBe(5);
  });

  it('10.7 should extract exam text and structure via ExamParser.parsePdf', async () => {
    // Test that ExamParser.parsePdf is defined as a function
    const hasPdfParser = app.eval('typeof ExamParser !== "undefined" && typeof ExamParser.parsePdf === "function"');
    expect(hasPdfParser).toBe(true);

    // Passing an empty buffer should resolve safely to an array without throwing unhandled rejection
    const result = await app.eval(`
      ExamParser.parsePdf(new ArrayBuffer(0), [])
        .catch(err => [])
    `);
    expect(Array.isArray(result)).toBe(true);
  });

  it('10.8 should parse real .xlsx workbook with separate Section column, merged cells, and Excel serial dates', () => {
    const XLSX = require('../../libs/xlsx.full.min.js');
    // Registered in ums_multiline: EEE442.2, EEE447.1, EEE410.1, EEE401.1, EEE441.2
    const registered = app.getActiveSemester().courses;

    // Build realistic SEU COE Excel sheet with banner rows, merged date/time cells, and Excel date serial
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['SOUTHEAST UNIVERSITY'],
      ['Office of the Controller of Examinations — Final Exam Routine (Fall 2026)'],
      [],
      ['Exam Date', 'Time Slot', 'Course Code', 'Section', 'Course Title', 'Room No'],
      // Row 5 (index 4): Excel serial 46404 => 2027-01-17, merged down to Row 6
      [{ t: 'n', v: 46404, z: 'dd/mm/yyyy' }, '10:00 AM - 12:00 PM', 'EEE 447', '1', 'Nano Electronic Devices', 'PC-422'],
      [null, null, 'EEE 447', '2', 'Nano Electronic Devices', 'PC-423'],
      ['18/01/2027', '02.00 PM - 04.00 PM', 'EEE442', '02', 'Optoelectronics Laboratory', 'PC-211'],
      ['18/01/2027', '02.00 PM - 04.00 PM', 'EEE442', '1', 'Optoelectronics Laboratory', 'PC-210'],
      ['19-Jan-2027', '10:00 AM - 12:00 PM', 'EEE410.1', '', 'Green Power and Energy', 'PC-312']
    ]);

    ws['!merges'] = [
      { s: { r: 4, c: 0 }, e: { r: 5, c: 0 } }, // Merge Exam Date across row 5-6
      { s: { r: 4, c: 1 }, e: { r: 5, c: 1 } }  // Merge Time Slot across row 5-6
    ];

    XLSX.utils.book_append_sheet(wb, ws, 'Final Exam');
    const xlsxBytes = Array.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));

    const parsed = app.eval(`
      ExamParser.parseXlsx(new Uint8Array(${JSON.stringify(xlsxBytes)}).buffer, ${JSON.stringify(registered)})
    `);

    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBe(5);

    // Merged cell date + time must carry to row 6, and Excel serial 46404 -> 2027-01-17
    const eee447Sec1 = parsed.find(e => e.baseCode === 'EEE447' && e.section === '1');
    const eee447Sec2 = parsed.find(e => e.baseCode === 'EEE447' && e.section === '2');
    expect(eee447Sec1).toBeDefined();
    expect(eee447Sec1.date).toBe('2027-01-17');
    expect(eee447Sec1.startTime).toBe('10:00');
    expect(eee447Sec1.isMatched).toBe(true);

    // EEE447 Sec 2 is NOT enrolled (student has Sec 1), must NOT match!
    expect(eee447Sec2).toBeDefined();
    expect(eee447Sec2.date).toBe('2027-01-17');
    expect(eee447Sec2.startTime).toBe('10:00');
    expect(eee447Sec2.isMatched).toBe(false);
    expect(eee447Sec2.sameCourseDiffSec).toBe(true);

    // Leading zero "02" normalizes to "2" and matches EEE442.2, while Sec 1 does not
    const eee442Sec2 = parsed.find(e => e.baseCode === 'EEE442' && e.section === '2');
    const eee442Sec1 = parsed.find(e => e.baseCode === 'EEE442' && e.section === '1');
    expect(eee442Sec2).toBeDefined();
    expect(eee442Sec2.isMatched).toBe(true);
    expect(eee442Sec2.startTime).toBe('14:00');
    expect(eee442Sec2.endTime).toBe('16:00');
    expect(eee442Sec1.isMatched).toBe(false);
    expect(eee442Sec1.sameCourseDiffSec).toBe(true);

    // Named month "19-Jan-2027" must convert to exact 2027-01-19 without UTC off-by-1 shift
    const eee410 = parsed.find(e => e.baseCode === 'EEE410');
    expect(eee410).toBeDefined();
    expect(eee410.date).toBe('2027-01-19');
    expect(eee410.isMatched).toBe(true);
  });

  it('10.9 should detect multi-section cells (comma, range, ALL) & inline section tags accurately', () => {
    const XLSX = require('../../libs/xlsx.full.min.js');
    const registered = app.getActiveSemester().courses; // EEE441.2, EEE401.1, EEE447.1

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Date', 'Start', 'End', 'Course', 'Sec', 'Room'],
      ['20/01/2027', { t: 'n', v: 10 / 24, z: 'hh:mm' }, { t: 'n', v: 12 / 24, z: 'hh:mm' }, 'EEE441', '1-3', 'PC-408'],
      ['21/01/2027', '10:00 AM', '12:00 PM', 'EEE 401 (Sec 1)', '', 'PC-417'],
      ['22/01/2027', '10:00 AM', '12:00 PM', 'EEE447', '2, 3', 'PC-429'],
      ['23/01/2027', '02:00 PM', '04:00 PM', 'CSE101', 'All', 'PC-301']
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const xlsxBytes = Array.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));

    const parsed = app.eval(`
      ExamParser.parseXlsx(new Uint8Array(${JSON.stringify(xlsxBytes)}).buffer, ${JSON.stringify(registered)})
    `);

    const eee441 = parsed.find(e => e.baseCode === 'EEE441');
    expect(eee441.isMatched).toBe(true);
    expect(eee441.courseCode).toBe('EEE441.2');
    expect(eee441.startTime).toBe('10:00');
    expect(eee441.endTime).toBe('12:00');

    const eee401 = parsed.find(e => e.baseCode === 'EEE401');
    expect(eee401.isMatched).toBe(true);
    expect(eee401.courseCode).toBe('EEE401.1');

    // EEE447 listed only for sections "2, 3" -> student is in section "1" -> MUST NOT MATCH
    const eee447 = parsed.find(e => e.baseCode === 'EEE447');
    expect(eee447.isMatched).toBe(false);
    expect(eee447.sameCourseDiffSec).toBe(true);

    // CSE101 is not enrolled even with "All"
    const cse101 = parsed.find(e => e.baseCode === 'CSE101');
    expect(cse101.isMatched).toBe(false);
  });

  it('10.10 should parse multi-sheet XLSX and headerless/banner-row XLSX sheets cleanly', () => {
    const XLSX = require('../../libs/xlsx.full.min.js');
    const registered = app.getActiveSemester().courses;

    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.aoa_to_sheet([
      ['Course Code', 'Sec', 'Date', 'Time', 'Room'],
      ['EEE447', '1', '17/01/2027', '10:00 AM - 12:00 PM', 'PC-422']
    ]);
    // Sheet 2 uses banner rows without column headers (fallback to parseText)
    const ws2 = XLSX.utils.aoa_to_sheet([
      ['Date: 21/01/2027'],
      ['Slot 1: 10:00 AM - 12:00 PM'],
      ['EEE 401 (VLSI I) Sec: 1 Room: PC-417'],
      ['EEE 441 (Optoelectronics) Sec: 2 Room: PC-408']
    ]);
    XLSX.utils.book_append_sheet(wb, ws1, 'Day 1');
    XLSX.utils.book_append_sheet(wb, ws2, 'Day 2');

    const xlsxBytes = Array.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    const parsed = app.eval(`
      ExamParser.parseXlsx(new Uint8Array(${JSON.stringify(xlsxBytes)}).buffer, ${JSON.stringify(registered)})
    `);

    expect(parsed.length).toBe(3);
    expect(parsed.every(e => e.isMatched)).toBe(true);
    expect(parsed.some(e => e.courseCode === 'EEE447.1' && e.date === '2027-01-17')).toBe(true);
    expect(parsed.some(e => e.courseCode === 'EEE401.1' && e.date === '2027-01-21')).toBe(true);
    expect(parsed.some(e => e.courseCode === 'EEE441.2' && e.date === '2027-01-21')).toBe(true);
  });

  it('10.11 should filter saved exams to matched course+section entries and update live countdown strip', () => {
    const XLSX = require('../../libs/xlsx.full.min.js');
    const registered = app.getActiveSemester().courses;

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Course Code', 'Section', 'Date', 'Time', 'Room'],
      ['EEE447', '1', '17/01/2027', '10:00 AM - 12:00 PM', 'PC-422'],
      ['EEE447', '2', '17/01/2027', '10:00 AM - 12:00 PM', 'PC-423'],
      ['CSE101', '1', '18/01/2027', '10:00 AM - 12:00 PM', 'PC-301'],
      ['EEE401', '1', '21/01/2027', '10:00 AM - 12:00 PM', 'PC-417']
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Exams');
    const xlsxBytes = Array.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));

    app.setMockTime(new Date(2027, 0, 10, 10, 0, 0, 0));

    app.eval(`
      const parsed = ExamParser.parseXlsx(new Uint8Array(${JSON.stringify(xlsxBytes)}).buffer, ${JSON.stringify(registered)});
      renderStagedExamReviewTable(parsed, true);
      saveExtractedExamSchedule();
    `);

    // Only the 2 exact course+section matches (EEE447.1 and EEE401.1) must be saved!
    const saved = app.eval('ExamManager.getAll()');
    expect(saved.length).toBe(2);
    expect(saved.some(e => e.courseCode === 'EEE447.1')).toBe(true);
    expect(saved.some(e => e.courseCode === 'EEE401.1')).toBe(true);
    expect(saved.some(e => e.courseCode === 'EEE447.2')).toBe(false);
    expect(saved.some(e => e.courseCode === 'CSE101.1')).toBe(false);

    // Live countdown strip must display valid short string, not "undefined"
    const stripTime = app.query('#stripNextExamTime').textContent;
    const dashCd = app.query('#dashExamCountdown').textContent;
    expect(stripTime).not.toBe('');
    expect(stripTime).not.toBe('undefined');
    expect(dashCd).not.toBe('undefined');
    expect(dashCd).toMatch(/07d/);
  });

  it('10.12 should handle corrupted or empty XLSX buffers safely without crashing', () => {
    const emptyRes = app.eval('ExamParser.parseXlsx(new ArrayBuffer(0), [])');
    expect(Array.isArray(emptyRes)).toBe(true);
    expect(emptyRes.length).toBe(0);

    const badBytes = Array.from(Buffer.from('not a valid xlsx file at all'));
    const badRes = app.eval(`ExamParser.parseXlsx(new Uint8Array(${JSON.stringify(badBytes)}).buffer, [])`);
    expect(Array.isArray(badRes)).toBe(true);
    expect(badRes.length).toBe(0);
  });

  it('10.13 should display #homeNextExamCard with exam clock time and handle single-digit/AMPM/ongoing exam times', () => {
    // Include single-digit hour, AM/PM range without minutes, and US date fallback
    app.eval(`
      ExamManager.saveSchedule([
        {
          id: 'ex-us-date',
          courseCode: 'EEE447.1',
          courseTitle: 'Nano Electronic Devices',
          section: '1',
          date: '1/17/2027',
          startTime: '9:30 AM',
          endTime: '11:30 AM',
          room: 'PC-422',
          type: 'Final'
        }
      ]);
    `);

    const stored = app.eval('ExamManager.getAll()');
    expect(stored[0].date).toBe('2027-01-17');
    expect(stored[0].startTime).toBe('09:30');

    // Evaluate from Jan 16, 2027 21:30 (12 hours before exam)
    app.setMockTime(new Date(2027, 0, 16, 21, 30, 0, 0));
    app.eval('updateLiveCountdowns()');

    const card = app.query('#homeNextExamCard');
    expect(card.className).not.toContain('hidden');
    expect(card.style.display).toBe('block');
    expect(app.query('#homeNextExamMeta').textContent).toContain('9:30 AM');
    expect(app.query('#homeNextExamCountdown').textContent).toContain('12:00:00');
    expect(app.query('#stripNextExamMeta').textContent).toContain('9:30 AM');

    // Yearless Jan date evaluated in December 2026 must roll forward to Jan 2027
    app.setMockTime(new Date(2026, 11, 6, 11, 0, 0, 0));
    const rolledDate = app.eval('normalizeExamDateStr("17-Jan")');
    expect(rolledDate).toBe('2027-01-17');
    expect(app.eval('normalizeExamDateStr("17th Jan 2027")')).toBe('2027-01-17');
    expect(app.eval('normalizeExamDateStr("Jan. 18, 2027")')).toBe('2027-01-18');

    // Ongoing exam: Jan 17, 2027 10:00 AM (during 9:30 AM - 11:30 AM)
    app.setMockTime(new Date(2027, 0, 17, 10, 0, 0, 0));
    app.eval('updateLiveCountdowns()');
    expect(app.query('#stripNextExamTime').textContent).toBe('LIVE NOW');
    expect(app.query('#homeNextExamLabel').textContent).toBe('Ends in');

    // Past exams still show "Completed" / "Done" on Home instead of falsely hiding as "No Exam"
    app.setMockTime(new Date(2027, 1, 1, 10, 0, 0, 0));
    app.eval('updateLiveCountdowns()');
    expect(app.query('#stripNextExamTime').textContent).toBe('Completed');
    expect(app.query('#homeNextExamCard').style.display).toBe('block');
    expect(app.query('#homeNextExamCountdown').textContent).toBe('Done');
  });

  it('10.14 should parse combined Date & Time columns and Slot-Matrix XLSX exam grids accurately', () => {
    const XLSX = require('../../libs/xlsx.full.min.js');
    const registered = app.getActiveSemester().courses;

    const wb = XLSX.utils.book_new();
    // Sheet 1: Combined "Date & Time" column
    const ws1 = XLSX.utils.aoa_to_sheet([
      ['Course Code', 'Section', 'Date & Time', 'Room'],
      ['EEE447', '1', '17/01/2027 10:00 AM - 12:00 PM', 'PC-422']
    ]);
    // Sheet 2: Slot-Matrix grid (dates as rows, time slots as columns)
    const ws2 = XLSX.utils.aoa_to_sheet([
      ['Exam Date', 'Day', '09:00 AM - 11:00 AM', '02:00 PM - 04:00 PM'],
      ['19/01/2027', 'Tue', 'EEE442.2 (PC-211)', 'EEE401.1 (PC-417)\nEEE447.2 (PC-423)']
    ]);
    XLSX.utils.book_append_sheet(wb, ws1, 'Combined');
    XLSX.utils.book_append_sheet(wb, ws2, 'Matrix');

    const bytes = Array.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    const parsed = app.eval(`
      ExamParser.parseXlsx(new Uint8Array(${JSON.stringify(bytes)}).buffer, ${JSON.stringify(registered)})
    `);

    const e447 = parsed.find(e => e.baseCode === 'EEE447' && e.section === '1');
    const e442 = parsed.find(e => e.baseCode === 'EEE442' && e.section === '2');
    const e401 = parsed.find(e => e.baseCode === 'EEE401' && e.section === '1');
    const e447Diff = parsed.find(e => e.baseCode === 'EEE447' && e.section === '2');

    expect(e447).toBeDefined();
    expect(e447.date).toBe('2027-01-17');
    expect(e447.startTime).toBe('10:00');
    expect(e447.isMatched).toBe(true);

    expect(e442).toBeDefined();
    expect(e442.date).toBe('2027-01-19');
    expect(e442.startTime).toBe('09:00');
    expect(e442.room).toBe('PC-211');
    expect(e442.isMatched).toBe(true);

    expect(e401).toBeDefined();
    expect(e401.date).toBe('2027-01-19');
    expect(e401.startTime).toBe('14:00');
    expect(e401.room).toBe('PC-417');
    expect(e401.isMatched).toBe(true);

    expect(e447Diff).toBeDefined();
    expect(e447Diff.isMatched).toBe(false);
    expect(e447Diff.sameCourseDiffSec).toBe(true);
  });

  it('10.15 should ignore SL/Slot/Fall/Room strings as dates and parse XLSX with SL column & Excel Date cells accurately', () => {
    const XLSX = require('../../libs/xlsx.full.min.js');
    const registered = app.getActiveSemester().courses;

    // Must return null for non-date tokens that V8 Date.parse falsely accepts
    ['1', '2', 'SL 1', 'Slot 1', 'Fall 2026', 'Day 1', 'PC-408'].forEach(tok => {
      expect(app.eval(`normalizeExamDateStr(${JSON.stringify(tok)})`)).toBe(null);
    });

    // Also "Smart Grid" containing "mar" must not block date detection on the same text line
    const smartParsed = app.eval(`ExamParser.parseText("EEE447.1 (Smart Grid & Nano) 22/01/2027 10:00 AM - 12:00 PM Room PC-422", ${JSON.stringify(registered)})`);
    expect(smartParsed.length).toBe(1);
    expect(smartParsed[0].date).toBe('2027-01-22');

    // Excel sheet with SL column (1, 2) + Fall 2026 banner + real Date object (new Date(2027, 0, 20))
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['SOUTHEAST UNIVERSITY — Fall 2026'],
      ['Day 1 Schedule'],
      ['SL', 'Course Code', 'Course Title', 'Section', 'Exam Date', 'Time Slot', 'Room'],
      [1, 'EEE447', 'Nano Electronic Devices', '1', new Date(2027, 0, 20), '10:00 AM - 12:00 PM', 'PC-422'],
      [2, 'EEE401', 'VLSI I', '1', new Date(2027, 0, 25), '02:00 PM - 04:00 PM', 'PC-417']
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Day 1');

    const bytes = Array.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    const parsed = app.eval(`ExamParser.parseXlsx(new Uint8Array(${JSON.stringify(bytes)}).buffer, ${JSON.stringify(registered)})`);

    expect(parsed.length).toBe(2);
    expect(parsed[0].date).toBe('2027-01-20');
    expect(parsed[1].date).toBe('2027-01-25');
  });
});
