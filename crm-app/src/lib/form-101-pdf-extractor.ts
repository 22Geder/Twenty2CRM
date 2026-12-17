import zlib from 'node:zlib'
import {
  buildForm101SectionsSummary,
  calculateReserveCombatPoints2026,
  createEmptyForm101Data,
  ddmmyyyyToIso,
  extractForm101FromPdfText,
  extractHintFromForm101FileName,
  FORM_101_TAX_YEAR,
  normalizeIsraeliIdNumber,
  type Form101Child,
  type Form101Data,
  type Form101SectionSummary,
} from '@/lib/form-101'

interface SpatialTextItem {
  str: string
  x: number
  y: number
  w: number
  h: number
}

interface SpatialMark {
  x: number
  y: number
  w: number
  h: number
}

interface ParsedPdfPage {
  pageNumber: number
  templateItems: SpatialTextItem[]
  filledItems: SpatialTextItem[]
  checkmarks: SpatialMark[]
  hasSignatureGraphic: boolean
  rawPageText: string
}

export interface SpatialForm101ExtractionResult {
  data: Partial<Form101Data>
  isOfficialDigital101: boolean
  confidence: 'high' | 'medium' | 'low'
  extractedText: string
  sectionsSummary: Form101SectionSummary[]
}

/**
 * חילוץ סימוני V/X וקטוריים ותמונות חתימה מתוך שכבת ה-XObjects של ה-PDF לפי סדר הדפים בעץ /Pages
 */
function extractGraphicMarksPerPage(
  buf: Buffer,
): Array<{ checkmarks: SpatialMark[]; hasSignatureGraphic: boolean }> {
  try {
    const raw = buf.toString('latin1')
    const objRegex = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g
    const objects = new Map<number, { dict: string; decoded: string | null }>()

    let m: RegExpExecArray | null
    while ((m = objRegex.exec(raw)) !== null) {
      const num = Number(m[1])
      const body = m[2]
      const streamIdx = body.indexOf('stream')
      let dict = body
      let decoded: string | null = null

      if (streamIdx !== -1) {
        dict = body.slice(0, streamIdx)
        let sStart = m.index + m[0].indexOf('stream') + 6
        if (buf[sStart] === 13 && buf[sStart + 1] === 10) sStart += 2
        else if (buf[sStart] === 10) sStart += 1

        let sEnd = m.index + m[0].lastIndexOf('endstream')
        if (sEnd > sStart) {
          if (buf[sEnd - 1] === 10) sEnd--
          if (buf[sEnd - 1] === 13) sEnd--
          if (dict.includes('FlateDecode') && !dict.includes('/Image')) {
            try {
              decoded = zlib.inflateSync(buf.subarray(sStart, sEnd)).toString('latin1')
            } catch {
              decoded = null
            }
          }
        }
      }
      objects.set(num, { dict, decoded })
    }

    // מציאת סדר הדפים המדויק דרך /Root -> /Pages -> /Kids רקורסיבי
    const orderedPageNums: number[] = []
    const visited = new Set<number>()
    const collectKids = (objNum: number) => {
      if (visited.has(objNum)) return
      visited.add(objNum)
      const obj = objects.get(objNum)
      if (!obj) return
      if (/\/Type\s*\/Page\b/.test(obj.dict) && !/\/Type\s*\/Pages\b/.test(obj.dict)) {
        orderedPageNums.push(objNum)
        return
      }
      const kidsMatch = /\/Kids\s*\[([\s\S]*?)\]/.exec(obj.dict)
      if (kidsMatch) {
        const refRe = /(\d+)\s+0\s+R/g
        let rm: RegExpExecArray | null
        while ((rm = refRe.exec(kidsMatch[1])) !== null) {
          collectKids(Number(rm[1]))
        }
      }
    }

    const rootMatch = /\/Root\s+(\d+)\s+0\s+R/.exec(raw)
    if (rootMatch) {
      const rootObj = objects.get(Number(rootMatch[1]))
      const pagesRef = rootObj ? /\/Pages\s+(\d+)\s+0\s+R/.exec(rootObj.dict) : null
      if (pagesRef) collectKids(Number(pagesRef[1]))
    }

    if (orderedPageNums.length === 0) {
      for (const [num, obj] of objects.entries()) {
        if (/\/Type\s*\/Page\b/.test(obj.dict) && !/\/Type\s*\/Pages\b/.test(obj.dict)) {
          orderedPageNums.push(num)
        }
      }
    }

    return orderedPageNums.map((pageObjNum) => {
      const p = objects.get(pageObjNum)
      if (!p) return { checkmarks: [], hasSignatureGraphic: false }

      let resText = p.dict
      const resRef = /\/Resources\s+(\d+)\s+0\s+R/.exec(p.dict)
      if (resRef && objects.has(Number(resRef[1]))) {
        resText += ' ' + (objects.get(Number(resRef[1]))?.dict || '')
      }

      const xobjMap = new Map<string, number>()
      const xobjBlock = /\/XObject\s*<<([\s\S]*?)>>/.exec(resText)
      if (xobjBlock) {
        const pairRe = /\/([A-Za-z0-9_]+)\s+(\d+)\s+0\s+R/g
        let pm: RegExpExecArray | null
        while ((pm = pairRe.exec(xobjBlock[1])) !== null) {
          xobjMap.set(pm[1], Number(pm[2]))
        }
      }

      const contentNums: number[] = []
      const arrMatch = /\/Contents\s*\[([\s\S]*?)\]/.exec(p.dict)
      if (arrMatch) {
        const rRe = /(\d+)\s+0\s+R/g
        let rm: RegExpExecArray | null
        while ((rm = rRe.exec(arrMatch[1])) !== null) contentNums.push(Number(rm[1]))
      } else {
        const singleMatch = /\/Contents\s+(\d+)\s+0\s+R/.exec(p.dict)
        if (singleMatch) contentNums.push(Number(singleMatch[1]))
      }

      const fullContent = contentNums.map((n) => objects.get(n)?.decoded || '').join('\n')
      const doRe =
        /([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+cm\s*\/([A-Za-z0-9_]+)\s+Do/g

      const checkmarks: SpatialMark[] = []
      let hasSignatureGraphic = false
      let dm: RegExpExecArray | null

      while ((dm = doRe.exec(fullContent)) !== null) {
        const x = parseFloat(dm[5])
        const y = parseFloat(dm[6])
        const name = dm[7]
        const targetNum = xobjMap.get(name)
        const target = targetNum ? objects.get(targetNum) : null
        if (!target) continue

        const bboxMatch =
          /\/BBox\s*\[\s*([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s+([0-9.-]+)\s*\]/.exec(
            target.dict,
          )
        const w = bboxMatch ? Math.abs(parseFloat(bboxMatch[3]) - parseFloat(bboxMatch[1])) : 0
        const h = bboxMatch ? Math.abs(parseFloat(bboxMatch[4]) - parseFloat(bboxMatch[2])) : 0

        const isGraphicCheckmark =
          Boolean(target.decoded) &&
          !target.decoded!.includes('BT') &&
          /\bm\b[\s\S]*\bl\b[\s\S]*\b[sSfB]\b/.test(target.decoded!) &&
          w > 0 &&
          w <= 28 &&
          h > 0 &&
          h <= 30

        if (isGraphicCheckmark) {
          checkmarks.push({ x, y, w, h })
        } else if (
          (target.dict.includes('/Image') || !target.decoded?.includes('/Tx')) &&
          x >= 20 &&
          x <= 150 &&
          y >= 160 &&
          y <= 215
        ) {
          hasSignatureGraphic = true
        }
      }

      return { checkmarks, hasSignatureGraphic }
    })
  } catch {
    return []
  }
}

function inBox(
  item: { x: number; y: number },
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
): boolean {
  return item.x >= xMin && item.x <= xMax && item.y >= yMin && item.y <= yMax
}

/**
 * חיבור תיבות טקסט בשורה בעברית (מימין לשמאל לפי x יורד) תוך שמירה על מילים צמודות
 */
function joinRtlBoxText(
  items: SpatialTextItem[],
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
): string {
  const matched = items
    .filter((it) => inBox(it, xMin, xMax, yMin, yMax))
    .sort((a, b) => b.x - a.x)

  if (matched.length === 0) return ''

  let out = ''
  for (let i = 0; i < matched.length; i++) {
    const curr = matched[i]
    const piece = curr.str.trim()
    if (!piece) continue
    if (i === 0) {
      out = piece
      continue
    }
    const prev = matched[i - 1]
    const hadExplicitSpace = curr.str.endsWith(' ') || prev.str.startsWith(' ')
    // בדיקת מרחק אופקי בין סוף התיבה השמאלית לבין תחילת התיבה הימנית (בציר X)
    const gap = prev.x - (curr.x + curr.w)
    if (
      !hadExplicitSpace &&
      (gap <= 1.8 || piece === '-' || piece === "''" || piece === '"' || out.endsWith('-'))
    ) {
      out += piece
    } else {
      out += ' ' + piece
    }
  }

  return out.replace(/\s+/g, ' ').trim()
}

/**
 * חיבור תווים ספרתיים/אנגליים משמאל לימין (לפי x עולה — כגון שנת מס, מיקוד, ת.ז, תאריך, אימייל)
 */
function joinLtrBoxText(
  items: SpatialTextItem[],
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
): string {
  return items
    .filter((it) => inBox(it, xMin, xMax, yMin, yMax))
    .sort((a, b) => a.x - b.x)
    .map((it) => it.str.trim())
    .join('')
    .trim()
}

function hasMarkNear(
  marks: SpatialMark[],
  targetX: number,
  targetY: number,
  tolX = 7.5,
  tolY = 5.5,
): boolean {
  return marks.some((m) => Math.abs(m.x - targetX) <= tolX && Math.abs(m.y - targetY) <= tolY)
}

function pickClosestMarkedOption<T extends string>(
  marks: SpatialMark[],
  options: Array<{ value: T; x: number; y: number }>,
  maxDist = 8.5,
): T | undefined {
  let bestVal: T | undefined
  let bestDist = maxDist
  for (const opt of options) {
    for (const m of marks) {
      const dist = Math.hypot(m.x - opt.x, m.y - opt.y)
      if (dist <= bestDist) {
        bestDist = dist
        bestVal = opt.value
      }
    }
  }
  return bestVal
}

/**
 * שחזור טקסט קריא (לפי שורות מלמעלה למטה ומימין לשמאל) מעמוד נספח (כגון תעודת שחרור מצה"ל / אישור תושבות)
 */
function reconstructReadablePageText(items: SpatialTextItem[]): string {
  if (items.length === 0) return ''
  const sorted = [...items].sort((a, b) => b.y - a.y || b.x - a.x)
  const rows: SpatialTextItem[][] = []
  for (const it of sorted) {
    const lastRow = rows[rows.length - 1]
    if (lastRow && Math.abs(lastRow[0].y - it.y) <= 3.5) {
      lastRow.push(it)
    } else {
      rows.push([it])
    }
  }
  return rows
    .map((row) =>
      row
        .sort((a, b) => b.x - a.x)
        .map((r) => r.str.trim())
        .filter(Boolean)
        .join(' '),
    )
    .join('\n')
}

/**
 * פענוח מלא של קובץ PDF של טופס 101 לפי סכמת הקואורדינטות של רשות המסים (עמודים 1–2 + נספחים)
 */
export async function extractForm101FromPdfBuffer(
  buffer: Buffer,
  fileName?: string,
): Promise<SpatialForm101ExtractionResult> {
  const graphicPages = extractGraphicMarksPerPage(buffer)
  const collectedPages: ParsedPdfPage[] = []
  let plainTextFallback = ''

  try {
    let pdfParse: any
    try {
      pdfParse = require('pdf-parse/lib/pdf-parse')
    } catch {
      pdfParse = require('pdf-parse')
    }

    const parsed = await Promise.race([
      pdfParse(buffer, {
        pagerender: async function (pageData: any) {
          const pageIdx =
            typeof pageData.pageIndex === 'number' ? pageData.pageIndex : collectedPages.length
          const tc = await pageData.getTextContent({
            normalizeWhitespace: false,
            disableCombineTextItems: false,
          })

          const templateItems: SpatialTextItem[] = []
          const filledItems: SpatialTextItem[] = []
          const textCheckmarks: SpatialMark[] = []

          for (const rawIt of tc.items || []) {
            const str = String(rawIt.str || '')
            if (!str.trim()) continue
            const x = Math.round((rawIt.transform?.[4] ?? 0) * 10) / 10
            const y = Math.round((rawIt.transform?.[5] ?? 0) * 10) / 10
            const w = Math.round((rawIt.width ?? 0) * 10) / 10
            const h = Math.round(Math.abs(rawIt.height || rawIt.transform?.[3] || 0) * 10) / 10

            if (h >= 35) {
              templateItems.push({ str, x, y, w, h })
            } else {
              if (/^[✓✔✗✘vVxX√]$/.test(str.trim())) {
                textCheckmarks.push({ x, y, w, h })
              } else {
                filledItems.push({ str, x, y, w, h })
              }
            }
          }

          // בדיקת שדות AcroForm אינטראקטיביים (אם הקובץ לא שוטח ל-XObjects)
          const annotCheckmarks: SpatialMark[] = []
          let annotSig = false
          if (typeof pageData.getAnnotations === 'function') {
            try {
              const annots = await pageData.getAnnotations()
              for (const a of annots || []) {
                const rect = Array.isArray(a.rect) ? a.rect : null
                if (!rect || rect.length < 4) continue
                const ax = Number(rect[0]) || 0
                const ay = Number(rect[1]) || 0
                const aw = Math.abs((Number(rect[2]) || 0) - ax)
                const ah = Math.abs((Number(rect[3]) || 0) - ay)

                if (a.fieldType === 'Sig') {
                  if (a.fieldValue) annotSig = true
                  continue
                }
                if (a.checkBox || a.radioButton) {
                  const val = String(a.fieldValue || a.buttonValue || '').trim()
                  if (val && val !== 'Off' && val !== 'false' && val !== '0') {
                    annotCheckmarks.push({ x: ax, y: ay, w: aw, h: ah })
                  }
                } else if (a.fieldType === 'Tx' && a.fieldValue) {
                  filledItems.push({
                    str: String(a.fieldValue),
                    x: ax,
                    y: ay,
                    w: aw,
                    h: ah || 11,
                  })
                }
              }
            } catch {
              // ignore annotation errors
            }
          }

          const gMarks = graphicPages[pageIdx] || { checkmarks: [], hasSignatureGraphic: false }
          const rawPageText = reconstructReadablePageText([...templateItems, ...filledItems])

          collectedPages.push({
            pageNumber: pageIdx + 1,
            templateItems,
            filledItems,
            checkmarks: [...gMarks.checkmarks, ...textCheckmarks, ...annotCheckmarks],
            hasSignatureGraphic: gMarks.hasSignatureGraphic || annotSig,
            rawPageText,
          })

          return rawPageText
        },
      }) as Promise<{ text?: string }>,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('pdf-parse timeout')), 15000),
      ),
    ])

    plainTextFallback = String(parsed?.text || '').trim()
  } catch {
    // fallback if pdf-parse fails
  }

  if (collectedPages.length === 0) {
    const fallbackData = extractForm101FromPdfText(plainTextFallback, fileName)
    const merged = { ...createEmptyForm101Data(), ...fallbackData }
    return {
      data: fallbackData,
      isOfficialDigital101: false,
      confidence: fallbackData.firstName || fallbackData.idNumber ? 'medium' : 'low',
      extractedText: plainTextFallback,
      sectionsSummary: buildForm101SectionsSummary(merged),
    }
  }

  // איתור עמוד 1 (פרטי המעסיק והעובד) ועמוד 2 (בקשה לפטור/זיכוי, תיאום מס וחתימה) גם אם הסדר ב-PDF שונה
  const page1 =
    collectedPages.find(
      (p) =>
        p.rawPageText.includes('פרטי המעסיק') &&
        (p.rawPageText.includes('פרטי העובד') || p.rawPageText.includes('מצב משפחתי')),
    ) || collectedPages[0]

  const page2 =
    collectedPages.find(
      (p) =>
        p !== page1 &&
        (p.rawPageText.includes('מבקש/ת פטור') ||
          p.rawPageText.includes('פקיד השומה אישר תיאום') ||
          p.rawPageText.includes('חייל/ת משוחרר')),
    ) || (collectedPages.length >= 2 ? collectedPages[1] : undefined)

  const attachmentPages = collectedPages.filter((p) => p !== page1 && p !== page2)

  const isOfficialTemplate =
    page1.templateItems.length >= 100 &&
    (page1.rawPageText.includes('פרטי המעסיק') || page1.rawPageText.includes('כרטיס עובד'))

  if (!isOfficialTemplate || page1.filledItems.length === 0) {
    const allText = collectedPages.map((p) => p.rawPageText).join('\n\n') || plainTextFallback
    const fallbackData = extractForm101FromPdfText(allText, fileName)
    const merged = { ...createEmptyForm101Data(), ...fallbackData }
    return {
      data: fallbackData,
      isOfficialDigital101: false,
      confidence: fallbackData.firstName && fallbackData.idNumber ? 'medium' : 'low',
      extractedText: allText,
      sectionsSummary: buildForm101SectionsSummary(merged),
    }
  }

  const base = createEmptyForm101Data()
  const p1Items = page1.filledItems
  const p1Marks = page1.checkmarks

  // ===== כותרת: שנת המס =====
  const yearDigits = joinLtrBoxText(p1Items, 210, 295, 736, 760).replace(/\D/g, '')
  if (/^202\d$/.test(yearDigits)) {
    base.taxYear = Number(yearDigits)
  }

  // ===== חלק א׳: פרטי המעסיק =====
  base.employerName = joinRtlBoxText(p1Items, 355, 545, 654, 676)
  base.employerAddress = joinRtlBoxText(p1Items, 205, 355, 654, 676)
  base.employerPhone = joinLtrBoxText(p1Items, 128, 205, 654, 676).replace(/[^\d+-]/g, '')
  const empDedRaw = joinLtrBoxText(p1Items, 24, 128, 654, 676).replace(/\D/g, '')
  if (empDedRaw) base.employerDeductionsFile = empDedRaw

  // ===== חלק ב׳: פרטי העובד/ת =====
  const rawEmpId = joinLtrBoxText(p1Items, 430, 548, 600, 622).replace(/\D/g, '')
  if (rawEmpId) base.idNumber = normalizeIsraeliIdNumber(rawEmpId)

  const rawPassport = joinLtrBoxText(p1Items, 382, 430, 600, 622)
  if (rawPassport) base.passportNumber = rawPassport

  base.lastName = joinRtlBoxText(p1Items, 310, 398, 600, 622)
  base.firstName = joinRtlBoxText(p1Items, 208, 310, 600, 622)

  const empBirthDigits = joinLtrBoxText(p1Items, 118, 208, 600, 622)
  const empBirthIso = ddmmyyyyToIso(empBirthDigits)
  if (empBirthIso) base.birthDate = empBirthIso

  const empAliyahDigits = joinLtrBoxText(p1Items, 24, 118, 600, 622)
  const empAliyahIso = ddmmyyyyToIso(empAliyahDigits)
  if (empAliyahIso) {
    base.section8.immigrationDate = empAliyahIso
  }

  // שורה 2: כתובת פרטית
  const street = joinRtlBoxText(p1Items, 228, 378, 578, 596)
  const houseNumber = joinLtrBoxText(p1Items, 200, 228, 578, 596)
  const city = joinRtlBoxText(p1Items, 108, 200, 578, 596)
  const postalCode = joinLtrBoxText(p1Items, 24, 108, 578, 596).replace(/\D/g, '')

  base.street = street
  base.houseNumber = houseNumber
  base.city = city
  base.postalCode = postalCode
  const streetLine = [street, houseNumber].filter(Boolean).join(' ').trim()
  base.address = [streetLine, city].filter(Boolean).join(', ')

  // שורה 3: מין, מצב משפחתי, תושבות, קיבוץ, קופת חולים
  const detectedGender = pickClosestMarkedOption(p1Marks, [
    { value: 'male' as const, x: 528.5, y: 554.5 },
    { value: 'female' as const, x: 528.5, y: 541.2 },
  ])
  if (detectedGender) base.gender = detectedGender

  const detectedMarital = pickClosestMarkedOption(p1Marks, [
    { value: 'single' as const, x: 488.0, y: 555.4 },
    { value: 'married' as const, x: 430.4, y: 555.4 },
    { value: 'divorced' as const, x: 363.0, y: 555.4 },
    { value: 'widowed' as const, x: 489.3, y: 542.0 },
    { value: 'separated' as const, x: 442.5, y: 542.0 },
  ])
  if (detectedMarital) base.maritalStatus = detectedMarital

  const detectedResident = pickClosestMarkedOption(p1Marks, [
    { value: 'yes' as const, x: 310.0, y: 554.5 },
    { value: 'no' as const, x: 310.0, y: 541.0 },
  ])
  if (detectedResident) base.isIsraeliResident = detectedResident === 'yes'

  const detectedKibbutz = pickClosestMarkedOption(p1Marks, [
    { value: 'no' as const, x: 270.8, y: 554.9 },
    { value: 'yes_transferred' as const, x: 248.6, y: 554.5 },
    { value: 'yes_not_transferred' as const, x: 270.6, y: 541.5 },
  ])
  if (detectedKibbutz) {
    base.isKibbutzMember = detectedKibbutz !== 'no'
    base.kibbutzIncomeTransferred = detectedKibbutz === 'yes_transferred'
  }

  const detectedHmoMember = pickClosestMarkedOption(p1Marks, [
    { value: 'no' as const, x: 123.4, y: 555.3 },
    { value: 'yes' as const, x: 123.4, y: 543.0 },
  ])
  if (detectedHmoMember) base.healthFundMember = detectedHmoMember === 'yes'

  const hmoText = joinRtlBoxText(p1Items, 24, 115, 536, 550)
  if (hmoText) base.healthFund = hmoText

  // שורה 4: אימייל וטלפונים
  const emailRaw = joinLtrBoxText(p1Items, 355, 545, 510, 530)
  if (emailRaw.includes('@')) base.email = emailRaw

  const secondaryPhone = joinLtrBoxText(p1Items, 204, 355, 510, 530).replace(/[^\d+-]/g, '')
  const mobilePhone = joinLtrBoxText(p1Items, 24, 204, 510, 530).replace(/[^\d+-]/g, '')
  base.phone = mobilePhone || secondaryPhone || ''
  if (mobilePhone && secondaryPhone && secondaryPhone !== mobilePhone) {
    base.secondaryPhone = secondaryPhone
  }

  // ===== חלק ג׳: פרטים על ילדיי מתחת לגיל 19 =====
  const childAreaItems = p1Items.filter((it) => inBox(it, 252, 518, 170, 455))
  if (childAreaItems.length > 0) {
    // מקבצים שורות ילדים לפי ציר Y (מרווח שורות בטופס הרשמי הוא כ-21.7pt)
    const sortedByY = [...childAreaItems].sort((a, b) => b.y - a.y)
    const rowCentersY: number[] = []
    for (const it of sortedByY) {
      if (!rowCentersY.some((ry) => Math.abs(ry - it.y) <= 8)) {
        rowCentersY.push(it.y)
      }
    }

    const children: Form101Child[] = []
    for (const ry of rowCentersY) {
      const cName = joinRtlBoxText(childAreaItems, 445, 518, ry - 7, ry + 7)
      const cIdRaw = joinLtrBoxText(childAreaItems, 342, 445, ry - 7, ry + 7).replace(/\D/g, '')
      const cBirthRaw = joinLtrBoxText(childAreaItems, 252, 342, ry - 7, ry + 7)
      const cBirthIso = ddmmyyyyToIso(cBirthRaw)

      if (!cName && !cIdRaw && !cBirthIso) continue

      // טור 1 (בחזקתי) נמצא ב-x≈530.4, טור 2 (מקבל קצבת ילדים מב"ל) נמצא ב-x≈520.2, שניהם ב-y ≈ ry - 3.6
      const inCustodyMarked = p1Marks.some(
        (m) => Math.abs(m.x - 530.4) <= 4.5 && Math.abs(m.y - (ry - 3.5)) <= 7.5,
      )
      const allowanceMarked = p1Marks.some(
        (m) => Math.abs(m.x - 520.2) <= 4.5 && Math.abs(m.y - (ry - 3.5)) <= 7.5,
      )

      children.push({
        name: cName,
        idNumber: cIdRaw ? normalizeIsraeliIdNumber(cIdRaw) : '',
        birthDate: cBirthIso,
        inCustody: inCustodyMarked || (!inCustodyMarked && !allowanceMarked),
        receivesChildAllowance: allowanceMarked,
        deferBirthYearPoint: false,
        isDisabled: false,
      })
    }
    base.children = children
  }

  // ===== חלק ד׳: פרטים על הכנסותיי ממעסיק זה =====
  const detectedIncomeType = pickClosestMarkedOption(p1Marks, [
    { value: 'monthly' as const, x: 238.5, y: 476.2 },
    { value: 'additional' as const, x: 238.5, y: 464.0 },
    { value: 'part_time' as const, x: 238.5, y: 452.0 },
    { value: 'daily_hourly' as const, x: 238.5, y: 440.0 },
    { value: 'pension' as const, x: 238.5, y: 428.0 },
    { value: 'scholarship' as const, x: 238.5, y: 416.0 },
  ])
  if (detectedIncomeType) base.incomeType = detectedIncomeType

  const startDigits = joinLtrBoxText(p1Items, 24, 126, 446, 466)
  const startIso = ddmmyyyyToIso(startDigits)
  if (startIso) base.startDate = startIso

  // ===== חלק ה׳: פרטים על הכנסות אחרות =====
  const otherIncomeChoice = pickClosestMarkedOption(p1Marks, [
    { value: 'no' as const, x: 236.8, y: 379.2 },
    { value: 'yes' as const, x: 236.8, y: 354.8 },
  ])
  if (otherIncomeChoice) {
    base.hasOtherIncome = otherIncomeChoice === 'yes'
  } else if (base.incomeType === 'additional') {
    base.hasOtherIncome = true
  }

  const otherTypes: string[] = []
  if (hasMarkNear(p1Marks, 236.5, 342.5, 5, 4.5)) otherTypes.push('משכורת חודש')
  if (hasMarkNear(p1Marks, 236.5, 331.5, 5, 4.5)) otherTypes.push('משרה נוספת')
  if (hasMarkNear(p1Marks, 236.5, 320.5, 5, 4.5)) otherTypes.push('משכורת חלקית')
  if (hasMarkNear(p1Marks, 118.6, 342.5, 5, 4.5)) otherTypes.push('שכר עבודה (יומי)')
  if (hasMarkNear(p1Marks, 118.6, 331.5, 5, 4.5)) otherTypes.push('קצבה')
  if (hasMarkNear(p1Marks, 118.6, 320.5, 5, 4.5)) otherTypes.push('מלגה')
  if (otherTypes.length > 0) {
    base.otherIncomeTypes = otherTypes
    base.hasOtherIncome = true
  }

  const creditClaimChoice = pickClosestMarkedOption(p1Marks, [
    { value: 'here' as const, x: 235.5, y: 297.0 },
    { value: 'elsewhere' as const, x: 235.5, y: 273.5 },
  ])
  if (creditClaimChoice) {
    base.requestsCreditPointsHere = creditClaimChoice === 'here'
  }
  if (hasMarkNear(p1Marks, 235.6, 249.5, 6, 5)) base.noOtherStudyFund = true
  if (hasMarkNear(p1Marks, 235.5, 215.0, 6, 5)) base.noOtherPension = true

  // ===== חלק ו׳: פרטים על בן/בת הזוג =====
  const spouseIdRaw = joinLtrBoxText(p1Items, 430, 548, 127, 145).replace(/\D/g, '')
  const spousePassport = joinLtrBoxText(p1Items, 382, 430, 127, 145)
  const spouseLast = joinRtlBoxText(p1Items, 312, 398, 127, 145)
  const spouseFirst = joinRtlBoxText(p1Items, 208, 312, 127, 145)
  const spouseBirthIso = ddmmyyyyToIso(joinLtrBoxText(p1Items, 118, 208, 127, 145))
  const spouseAliyahIso = ddmmyyyyToIso(joinLtrBoxText(p1Items, 24, 118, 127, 145))

  if (spouseIdRaw) base.spouseIdNumber = normalizeIsraeliIdNumber(spouseIdRaw)
  if (spousePassport) base.spousePassportNumber = spousePassport
  if (spouseFirst) base.spouseFirstName = spouseFirst
  if (spouseLast) base.spouseLastName = spouseLast
  const combinedSpouseName = [spouseFirst, spouseLast].filter(Boolean).join(' ').trim()
  if (combinedSpouseName) base.spouseName = combinedSpouseName
  if (spouseBirthIso) base.spouseBirthDate = spouseBirthIso
  if (spouseAliyahIso) base.spouseImmigrationDate = spouseAliyahIso

  const spouseIncomeChoice = pickClosestMarkedOption(p1Marks, [
    { value: 'none' as const, x: 410.0, y: 117.0 },
    { value: 'has_income' as const, x: 282.7, y: 117.0 },
  ])
  if (spouseIncomeChoice) {
    base.spouseHasIncome = spouseIncomeChoice === 'has_income'
  }
  const spouseIncomeKind = pickClosestMarkedOption(p1Marks, [
    { value: 'work_pension_business' as const, x: 160.3, y: 117.2 },
    { value: 'other' as const, x: 78.0, y: 117.0 },
  ])
  if (spouseIncomeKind) {
    base.spouseIncomeType = spouseIncomeKind
    base.spouseHasIncome = true
  }

  // ===== עמוד 2: חלק ח׳ (1–16), חלק ט׳ (תיאום מס) וחלק י׳ (הצהרה וחתימה) =====
  if (page2) {
    const p2Items = page2.filledItems
    const p2Marks = page2.checkmarks

    // ת.ז בראש עמוד 2 כאימות נוסף אם היה חסר בעמוד 1
    if (!base.idNumber) {
      const topId = joinLtrBoxText(p2Items, 70, 200, 808, 828).replace(/\D/g, '')
      if (topId) base.idNumber = normalizeIsraeliIdNumber(topId)
    }

    // ח(1): אני תושב/ת ישראל
    if (hasMarkNear(p2Marks, 511.2, 791.8, 7, 5.5)) {
      base.isIsraeliResident = true
    }

    // ח(2א) + ח(2ב): נכה 100% / עיוור לצמיתות
    if (hasMarkNear(p2Marks, 511.0, 776.0, 7, 5.5)) {
      base.section8.exemptBlindOrDisabled100 = true
    }
    if (hasMarkNear(p2Marks, 511.0, 753.5, 7, 5.5)) {
      base.section8.monthlyDisabilityAllowance = true
    }

    // ח(3): תושב/ת קבוע/ה ביישוב מזכה
    const locSinceIso = ddmmyyyyToIso(joinLtrBoxText(p2Items, 235, 340, 732, 745))
    const locName = joinRtlBoxText(p2Items, 250, 430, 718, 731)
    if (hasMarkNear(p2Marks, 511.2, 736.2, 7, 5.5) || locName || locSinceIso) {
      base.section8.qualifyingLocality = true
      if (locName) base.section8.localityName = locName
      if (locSinceIso) base.section8.localitySinceDate = locSinceIso
    }

    // ח(4): עולה חדש/ה או תושב/ת חוזר/ת
    const p2AliyahIso = ddmmyyyyToIso(joinLtrBoxText(p2Items, 305, 420, 704, 718))
    if (p2AliyahIso) base.section8.immigrationDate = p2AliyahIso
    if (hasMarkNear(p2Marks, 512.0, 709.5, 7, 6) || p2AliyahIso) {
      base.section8.newImmigrant = true
    }

    // ח(5): בן/בת זוג ללא הכנסה (זכאי לפי סעיף 37)
    if (hasMarkNear(p2Marks, 511.0, 669.5, 7, 5.5)) {
      base.section8.spouseWithoutIncomeEligible = true
    }

    // ח(6): הורה במשפחה חד-הורית החי בנפרד
    if (hasMarkNear(p2Marks, 511.0, 647.5, 7, 5.5)) {
      base.section8.singleParent = true
    }

    // ח(7) מול ח(8): ילדים בחזקה (מקבל קצבת ילדים) מול הורה שני (אב נשוי וכו')
    base.section8.claimsChildrenSec7 = hasMarkNear(p2Marks, 511.0, 624.0, 7, 6)
    base.section8.claimsChildrenSec8 = hasMarkNear(p2Marks, 511.2, 565.5, 7, 6)

    // ח(9): הורה יחיד (אין הורה שני)
    if (hasMarkNear(p2Marks, 511.0, 515.5, 7, 5.5)) {
      base.section8.soleParentNoOtherParent = true
    }

    // ח(10): ילדיי שאינם בחזקתי ואני משתתף בכלכלתם
    if (hasMarkNear(p2Marks, 511.0, 497.5, 7, 5.5)) {
      base.section8.childrenNotInCustodySupport = true
    }

    // ח(11): הורה לילדים עם מוגבלות מתחת לגיל 19
    if (hasMarkNear(p2Marks, 511.0, 472.5, 7, 5.5)) {
      const disCountRaw = joinLtrBoxText(p2Items, 420, 478, 467, 481).replace(/\D/g, '')
      base.section8.disabledChildrenCount = Math.max(1, Number(disCountRaw) || 1)
    }

    // ח(12): מזונות לבן/בת זוג לשעבר (למי שנישא בשנית)
    if (hasMarkNear(p2Marks, 511.0, 449.5, 7, 5.5)) {
      base.section8.payingAlimony = true
    }

    // ח(13): גיל 16–18 בשנת המס
    if (hasMarkNear(p2Marks, 511.0, 433.5, 7, 5.5)) {
      base.section8.teenager16to18 = true
    }

    // ח(14): חייל/ת משוחרר/ת / שירות לאומי
    const srvStartIso = ddmmyyyyToIso(joinLtrBoxText(p2Items, 165, 265, 415, 428))
    const srvEndIso = ddmmyyyyToIso(joinLtrBoxText(p2Items, 40, 140, 415, 428))
    const soldierMarked = hasMarkNear(p2Marks, 511.2, 419.0, 7, 5.5)
    if (soldierMarked || srvStartIso || srvEndIso) {
      if (srvStartIso) base.section8.militaryServiceStartDate = srvStartIso
      if (srvEndIso) base.section8.militaryDischargeDate = srvEndIso
      if (srvStartIso && srvEndIso) {
        const [sy, sm] = srvStartIso.split('-').map(Number)
        const [ey, em] = srvEndIso.split('-').map(Number)
        const months = Math.max(0, (ey - sy) * 12 + (em - sm))
        base.section8.militaryServiceMonths = months
        const fullMin = base.gender === 'female' ? 22 : 23
        base.section8.dischargedSoldier = months >= fullMin ? 'full' : months >= 12 ? 'partial' : 'full'
      } else {
        base.section8.dischargedSoldier = 'full'
      }
    }

    // ח(15): סיום לימודים לתואר אקדמי / תעודת הוראה / הנדסאי
    if (hasMarkNear(p2Marks, 511.0, 394.5, 7, 5.5)) {
      base.section8.academicDegree = 'bachelor'
    }

    // ח(16): שירתתי כלוחם/ת מילואים בשנת המס הקודמת (סעיף 39ב)
    const reserveDaysRaw = joinLtrBoxText(p2Items, 300, 395, 378, 390).replace(/\D/g, '')
    const reserveMarked = hasMarkNear(p2Marks, 511.0, 381.5, 7, 5.5)
    if (reserveMarked || reserveDaysRaw) {
      const days = Number(reserveDaysRaw) || 0
      base.section8.reserveCombatDays = days
      base.section8.reserveCombatPoints = calculateReserveCombatPoints2026(days)
    }

    // חלק ט׳: תיאום מס
    const t1 = hasMarkNear(p2Marks, 512.5, 351.2, 7, 5.5)
    const t2 = hasMarkNear(p2Marks, 512.5, 322.0, 7, 5.5)
    const t3 = hasMarkNear(p2Marks, 512.5, 241.5, 7, 5.5)
    base.section9 = {
      noIncomePriorToStart: t1,
      additionalIncomesCoordination: t2,
      taxAssessorApprovalAttached: t3,
    }
    if (t2 || t3) {
      base.hasTaxCoordination = true
    }

    // חלק י׳: תאריך וחתימת העובד/ת
    const sigDateIso = ddmmyyyyToIso(joinLtrBoxText(p2Items, 125, 230, 182, 196))
    if (sigDateIso) base.signatureDate = sigDateIso
    base.signedByEmployee = page2.hasSignatureGraphic || Boolean(sigDateIso)
  }

  // ===== עמודים 3+: סריקת נספחים ואישורים מצורפים =====
  const attachedDocuments: string[] = []
  for (const attPage of attachmentPages) {
    const headerBanner = joinRtlBoxText(attPage.filledItems, 20, 560, 775, 825)
    if (headerBanner) {
      const cleanLabel = (headerBanner.split('|').pop()?.trim() || headerBanner.trim())
        .replace(/\)(\d+)\(/g, '($1)')
      if (cleanLabel && !attachedDocuments.includes(cleanLabel)) {
        attachedDocuments.push(cleanLabel)
      }
    }

    const txt = attPage.rawPageText
    if (txt.includes('תעודת שחרור') || txt.includes('משוחרר משירות סדיר')) {
      if (!attachedDocuments.some((d) => d.includes('תעודת שחרור'))) {
        attachedDocuments.push('תעודת שחרור מצה"ל')
      }
      // חילוץ תאריך שחרור ומשך שירות מתוך אישור קצינת פניות הציבור של צה"ל אם קיים
      const disMatch = /תאריך\s+שחרור\s*:\s*(\d{2}[./]\d{2}[./]\d{4})/.exec(txt)
      if (disMatch && !base.section8.militaryDischargeDate) {
        const iso = ddmmyyyyToIso(disMatch[1])
        if (iso) base.section8.militaryDischargeDate = iso
      }
      const durMatch = /חובה\s*:\s*(\d+)\s*שנים\s*(\d+)\s*חודשים/.exec(txt)
      if (durMatch) {
        const months = Number(durMatch[1]) * 12 + Number(durMatch[2])
        base.section8.militaryServiceMonths = months
        const fullMin = base.gender === 'female' ? 22 : 23
        base.section8.dischargedSoldier = months >= fullMin ? 'full' : months >= 12 ? 'partial' : 'none'
      }
    }
    if (txt.includes('שירות מילואים כלוחם') && !attachedDocuments.some((d) => d.includes('מילואים'))) {
      attachedDocuments.push('אישור צה"ל על שירות מילואים כלוחם')
    }
    if (txt.includes('תעודת עולה') && !attachedDocuments.some((d) => d.includes('עולה'))) {
      attachedDocuments.push('תעודת עולה')
    }
    if (
      (txt.includes('הרשות המקומית') || txt.includes('אישור תושבות')) &&
      !attachedDocuments.some((d) => d.includes('תושבות'))
    ) {
      attachedDocuments.push('אישור תושבות ביישוב מזכה')
    }
  }
  if (attachedDocuments.length > 0) {
    base.attachedDocuments = attachedDocuments
  }

  // השלמת גיבוי משם הקובץ רק אם שדה חסר לחלוטין
  const fileHint = extractHintFromForm101FileName(fileName)
  if (!base.firstName && fileHint.firstName) base.firstName = fileHint.firstName
  if (!base.lastName && fileHint.lastName) base.lastName = fileHint.lastName
  if (!base.idNumber && fileHint.idNumber) base.idNumber = fileHint.idNumber

  const sectionsSummary = buildForm101SectionsSummary(base)
  base.parsedSections = sectionsSummary

  const fullExtractedText = collectedPages.map((p) => p.rawPageText).join('\n\n')
  const hasCoreIdentity = Boolean((base.firstName || base.lastName) && base.idNumber)

  return {
    data: base,
    isOfficialDigital101: true,
    confidence: hasCoreIdentity ? 'high' : 'medium',
    extractedText: fullExtractedText,
    sectionsSummary,
  }
}
