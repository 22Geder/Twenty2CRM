import { describe, expect, it } from 'vitest'
import {
  buildForm101SectionsSummary,
  calculateChildCreditPoints2026,
  calculateReserveCombatPoints2026,
  createEmptyForm101Data,
  evaluateDischargedSoldier2026,
  evaluateForm101,
  evaluateNewImmigrant2026,
  extractHintFromForm101FileName,
  findBestMatchingTimesheetIndex,
  FORM_101_PAGE_SECTIONS,
  isValidIsraeliId,
  normalizeIsraeliIdNumber,
} from '@/lib/form-101'

describe('form-101 Israeli Tax Law 2026 & Schema Engine', () => {
  it('כולל את כל סקציות הדף של טופס 101 הרשמי (א׳ עד י׳ + נספחים)', () => {
    const codes = FORM_101_PAGE_SECTIONS.map((s) => s.code)
    expect(codes).toEqual(['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'נספחים'])
  })

  it('מאמת ספרת ביקורת ת.ז ישראלית ומשלים 0 מוביל ל-8 ספרות', () => {
    // 000000018 היא ת.ז תקינה ספרתית לפי Luhn (1*2=2 -> 2+8=10)
    expect(isValidIsraeliId('000000018')).toBe(true)
    expect(normalizeIsraeliIdNumber('00000018')).toBe('000000018')
    expect(isValidIsraeliId('123456789')).toBe(false)
  })

  it('מחשב נקודות זיכוי למשרת מילואים כלוחם לפי סעיף 39ב (2026)', () => {
    expect(calculateReserveCombatPoints2026(0)).toBe(0)
    expect(calculateReserveCombatPoints2026(29)).toBe(0)
    expect(calculateReserveCombatPoints2026(30)).toBe(0.5)
    expect(calculateReserveCombatPoints2026(39)).toBe(0.5)
    expect(calculateReserveCombatPoints2026(40)).toBe(0.75)
    expect(calculateReserveCombatPoints2026(49)).toBe(0.75)
    expect(calculateReserveCombatPoints2026(50)).toBe(1)
    expect(calculateReserveCombatPoints2026(55)).toBe(1.25)
    expect(calculateReserveCombatPoints2026(110)).toBe(4)
    expect(calculateReserveCombatPoints2026(117)).toBe(4) // תקרה של 4.00 נקודות
  })

  it('מקפיא מניין חודשי עולה חדש בזמן שירות חובה בצה"ל לפי סעיף 35(ד)', () => {
    // עולה מ-07/2021 (מסלול 42 חודשים) ששירת בצה"ל 05/2022–01/2025 (33 חודשים מוקפאים)
    const imm = evaluateNewImmigrant2026({
      newImmigrant: true,
      immigrationDate: '2021-07-28',
      serviceStartDate: '2022-05-08',
      dischargeDate: '2025-01-07',
      taxYear: 2026,
    })
    expect(imm.points).toBeGreaterThan(1)
    expect(imm.detail).toContain('הקפאת מניין חודשים')
  })

  it('מחשב חייל משוחרר לפי אורך שירות וחלון 36 חודשים מהחודש שלאחר השחרור (סעיף 39א)', () => {
    const soldier = evaluateDischargedSoldier2026({
      dischargedSoldier: 'full',
      gender: 'male',
      serviceStartDate: '2022-07-10',
      dischargeDate: '2025-03-26',
      taxYear: 2026,
    })
    expect(soldier.effectiveTier).toBe('full')
    expect(soldier.eligibleMonthsInYear).toBe(12)
    expect(soldier.points).toBe(2)
  })

  it('מבחין בין אם / מקבל קצבת ילדים (ח׳7 = 2 נק׳ לגילאי 6–17) לבין אב נשוי (ח׳8 = 1 נק׳ לגילאי 6–17)', () => {
    const childAge14 = {
      name: 'ילד',
      birthDate: '2012-04-01',
      inCustody: true,
      receivesChildAllowance: false,
    }

    const fatherRes = calculateChildCreditPoints2026(childAge14, 2026, false, {
      gender: 'male',
      maritalStatus: 'married',
      claimsChildrenSec8: true,
    })
    expect(fatherRes.points).toBe(1)

    const motherRes = calculateChildCreditPoints2026(
      { ...childAge14, receivesChildAllowance: true },
      2026,
      false,
      {
        gender: 'female',
        maritalStatus: 'married',
        claimsChildrenSec7: true,
      },
    )
    expect(motherRes.points).toBe(2)

    // בגיל שנתיים — גם האב וגם האם מקבלים 4.5 נקודות!
    const toddler = {
      name: 'פעוט',
      birthDate: '2024-05-01',
      inCustody: true,
      receivesChildAllowance: false,
    }
    expect(
      calculateChildCreditPoints2026(toddler, 2026, false, {
        gender: 'male',
        maritalStatus: 'married',
        claimsChildrenSec8: true,
      }).points,
    ).toBe(4.5)
  })

  it('מתאים עובד מדוח שעות לכרטיס עובד גם כשסדר שם משפחה ושם פרטי הפוך', () => {
    const idx = findBestMatchingTimesheetIndex(
      [
        { employeeName: 'כהן יוסף', employeeIdNumber: '1001' },
        { employeeName: 'ישראלי דניאל', employeeIdNumber: '2518' },
      ],
      { firstName: 'דניאל', lastName: 'ישראלי', fullName: 'דניאל ישראלי', idNumber: '000000018' },
    )
    expect(idx).toBe(1)
  })

  it('מחלץ רמז שם ות.ז משם קובץ של טופס 101 ובונה סיכום סקציות מלא', () => {
    const hint = extractHintFromForm101FileName('טופס 101 - דניאל ישראלי - 000000018 (1).pdf')
    expect(hint.firstName).toBe('דניאל')
    expect(hint.lastName).toBe('ישראלי')
    expect(hint.idNumber).toBe('000000018')

    const form = createEmptyForm101Data()
    form.firstName = 'דניאל'
    form.lastName = 'ישראלי'
    form.idNumber = '000000018'
    form.birthDate = '2002-08-31'
    form.phone = '0501112233'
    form.address = 'הנביאים 3, אשדוד'
    form.section8.reserveCombatDays = 117
    form.section8.reserveCombatPoints = calculateReserveCombatPoints2026(117)
    form.attachedDocuments = ['צילום תעודת זהות וספח', 'אישור מצה"ל על שירות מילואים כלוחם']

    const ev = evaluateForm101(form)
    expect(ev.totalCreditPoints).toBe(6.25) // 2.25 תושב + 4.00 לוחם מילואים
    expect(ev.completenessStatus).toBe('COMPLETE')

    const summary = buildForm101SectionsSummary(form)
    expect(summary.some((s) => s.code === 'ח׳' && s.items.some((i) => i.includes('117')))).toBe(true)
    expect(summary.some((s) => s.code === 'נספחים')).toBe(true)
  })
})
