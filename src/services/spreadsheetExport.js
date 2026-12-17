const AppError = require('../utils/AppError');

function xml(value = '') {
  return String(value).replace(/[<>&"']/g, (char) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'
  }[char]));
}

function serializedValue(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function columnValue(column, row) {
  return typeof column.value === 'function' ? column.value(row) : row?.[column.key];
}

function spreadsheetWidth(column, rows) {
  const lengths = [String(column.label || '').length, ...rows.slice(0, 500).map((row) => serializedValue(columnValue(column, row)).length)];
  return Math.min(360, Math.max(82, Math.max(...lengths, 1) * 7.2 + 24));
}

function createSpreadsheet(columns, rows, { title = 'گزارش چویل' } = {}) {
  if (!Array.isArray(columns) || !columns.length || !Array.isArray(rows)) {
    throw new AppError('ساختار خروجی اکسل معتبر نیست', 500);
  }
  const widths = columns.map((column) => `<Column ss:AutoFitWidth="0" ss:Width="${spreadsheetWidth(column, rows).toFixed(0)}"/>`).join('');
  const header = columns.map((column) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${xml(column.label)}</Data></Cell>`).join('');
  let previousSection = '';
  const body = rows.map((row, rowIndex) => {
    const cells = columns.map((column, columnIndex) => {
      const raw = columnValue(column, row);
      const number = typeof raw === 'number' && Number.isFinite(raw);
      const value = serializedValue(raw);
      const sectionChanged = columnIndex === 0 && value && value !== previousSection;
      const style = sectionChanged ? 'Section' : rowIndex % 2 ? 'RowAlt' : 'Row';
      if (columnIndex === 0 && value) previousSection = value;
      return `<Cell ss:StyleID="${style}"><Data ss:Type="${number ? 'Number' : 'String'}">${xml(value)}</Data></Cell>`;
    }).join('');
    return `<Row ss:AutoFitHeight="1">${cells}</Row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<DocumentProperties xmlns="urn:schemas-microsoft-com:office:office"><Title>${xml(title)}</Title><Author>Chavill</Author></DocumentProperties>
<Styles>
  <Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Center" ss:ReadingOrder="RightToLeft" ss:WrapText="1"/><Font ss:FontName="Tahoma" ss:Size="10"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#DDE8E3"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#DDE8E3"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#DDE8E3"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#DDE8E3"/></Borders></Style>
  <Style ss:ID="Header"><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft" ss:WrapText="1"/><Font ss:FontName="Tahoma" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0F6B4F" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Row"><Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/></Style>
  <Style ss:ID="RowAlt"><Interior ss:Color="#F4F9F7" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Section"><Font ss:FontName="Tahoma" ss:Size="10" ss:Bold="1" ss:Color="#0B4E3B"/><Interior ss:Color="#DDF3EA" ss:Pattern="Solid"/></Style>
</Styles>
<Worksheet ss:Name="گزارش"><Table>${widths}<Row ss:Height="32">${header}</Row>${body}</Table>
<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><DisplayRightToLeft/><FreezePanes/><FrozenNoSplit/><SplitHorizontal>1</SplitHorizontal><TopRowBottomPane>1</TopRowBottomPane><ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios></WorksheetOptions>
<AutoFilter x:Range="R1C1:R${Math.max(1, rows.length + 1)}C${columns.length}" xmlns="urn:schemas-microsoft-com:office:excel"/>
</Worksheet></Workbook>`;
}

function sendSpreadsheet(res, filename, columns, rows, options = {}) {
  const safeFilename = String(filename || 'chavill-export.xls').replace(/[^a-zA-Z0-9._-]/g, '-');
  res.set({
    'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
    'Content-Disposition': `attachment; filename="${safeFilename}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store, max-age=0'
  });
  res.send(createSpreadsheet(columns, rows, options));
}

module.exports = { createSpreadsheet, sendSpreadsheet };
