/**
 * src/controllers/pdf.controller.js
 * Headless browser pipeline to render the React print route and export an A4 PDF.
 */
const mongoose = require('mongoose')
const { ownedReport } = require('../utils/ownedAssessment')
const logger = require('../utils/logger')

/**
 * GET /api/audit/:id/export
 * Launches Puppeteer, seeds JWT in localStorage on CLIENT_URL, navigates to /print/:id, and streams PDF buffer.
 */
exports.exportAuditReport = async (req, res, next) => {
  const { id } = req.params
  let browser = null

  try {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid audit report ID.' })
    }

    const report = await ownedReport(req.user._id, { _id: id })
    if (!report) {
      return res.status(404).json({ success: false, message: 'Audit report not found.' })
    }

    if (!req.user || req.user.role !== 'evaluator') {
      return res.status(403).json({ success: false, message: 'Forbidden: Only evaluators may export evaluation dossiers.' })
    }

    if (report.status !== 'completed') {
      return res.status(400).json({ success: false, message: 'Audit must be completed before exporting a PDF dossier.' })
    }

    const authHeader = req.headers.authorization
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : ''

    const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173'
    const printUrl = `${CLIENT_URL}/print/${id}`
    logger.info(`[PDF Engine] Spawning Chromium to render print report for ${id}`)

    const puppeteer = require('puppeteer')
    browser = await puppeteer.launch({
      headless: 'new',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--font-render-hinting=none'
      ]
    })

    const page = await browser.newPage()
    await page.setViewport({ width: 1200, height: 1600, deviceScaleFactor: 2 })

    // Pre-seed JWT in localStorage on the origin without exposing tokens in URL query strings
    const clientOrigin = new URL(CLIENT_URL).origin
    await page.goto(clientOrigin, { waitUntil: 'domcontentloaded', timeout: 15000 })
    if (new URL(page.url()).origin !== clientOrigin) throw new Error('Print origin redirected unexpectedly.')
    if (token) {
      await page.evaluate(({ accessToken, id, role }) => {
        localStorage.setItem('codedna_token', accessToken)
        localStorage.setItem('codedna_user', JSON.stringify({ _id: id, role }))
      }, { accessToken: token, id: String(req.user._id), role: req.user.role })
    }

    await page.goto(printUrl, {
      waitUntil: 'networkidle2',
      timeout: 30000
    })

    if (new URL(page.url()).origin !== clientOrigin) throw new Error('Print origin redirected unexpectedly.')
    await page.waitForSelector('#pdf-render-ready', { timeout: 20000 })
    await new Promise((resolve) => setTimeout(resolve, 800))

    const pdfUint8Array = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margin: {
        top: '8mm',
        right: '8mm',
        bottom: '8mm',
        left: '8mm'
      }
    })

    const binaryBuffer = Buffer.from(pdfUint8Array)
    logger.info(`[PDF Engine] Generated binary PDF buffer (${binaryBuffer.length} bytes) for report ${id}`)

    const cleanFilename = (report.submissionName || 'Audit').replace(/[^a-zA-Z0-9]/g, '-')
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Length', binaryBuffer.length)
    res.setHeader('Content-Disposition', `attachment; filename="CodeDNA-Forensic-Report-${cleanFilename}.pdf"`)
    res.end(binaryBuffer)
  } catch (error) {
    logger.error(`[PDF Engine] Generation crashed: ${error.message}`)
    next(error)
  } finally {
    if (browser) {
      await browser.close().catch(() => {})
    }
  }
}
