// Các quy tắc dùng chung cho chữ nhập tay, DOCX và từng trang PDF.
const V4OcrRules = (() => {
  const agency = /^(?:ỦY BAN (?:NHÂN DÂN|MTTQ|MẶT TRẬN)|UỶ BAN (?:NHÂN DÂN|MTTQ|MẶT TRẬN)|UBND|ĐẢNG (?:BỘ|ỦY|UỶ)|(?:TỈNH|HUYỆN|THÀNH) (?:ỦY|UỶ)|SỞ|BỘ|PHÒNG|BAN|HỘI|ĐOÀN|LIÊN ĐOÀN|CÔNG AN|BỘ CHỈ HUY|QUÂN KHU|TRUNG ĐOÀN|TRUNG TÂM)\s+\S/u;
  function issuer(lines) {
    return lines.map(line => line.replace(/\s+(?:CỘNG HÒA XÃ HỘI|ĐẢNG CỘNG SẢN VIỆT NAM).*$/u, '').trim())
      .filter(line => line.length <= 120 && line === line.toLocaleUpperCase('vi') && agency.test(line)).pop() || '';
  }

  function scanIssuer(lines) {
    const fold = value => value.normalize('NFD').replace(/\p{M}/gu,'');
    const prefixes = {'TINH':'TỈNH','HUYEN':'HUYỆN','QUAN':'QUẬN','PHUONG':'PHƯỜNG','XA':'XÃ','THANH PHO':'THÀNH PHỐ'};
    for(let i=0;i+1<lines.length;i++){
      if(fold(lines[i])!=='UY BAN NHAN DAN')continue;
      const parts=lines[i+1].split(/\s+/u);
      const count=fold(parts.slice(0,2).join(' '))==='THANH PHO'?2:1;
      const standard=prefixes[fold(parts.slice(0,count).join(' '))];
      const locality=parts.slice(count).join(' ');
      if(typeof standard==='string'&&/^[\p{Lu}\s-]{2,70}$/u.test(locality))return 'ỦY BAN NHÂN DÂN '+standard+' '+locality;
    }
    return issuer(lines);
  }

  function needsRecognition(text) {
    const compact = String(text || '').replace(/\s/gu, '');
    const useful = (compact.match(/[\p{L}\p{N}]/gu) || []).length;
    return useful < 80 || useful / compact.length < 0.65 || /[\uFFFD\uE000-\uF8FF]{3}/u.test(compact);
  }

  function normalizeText(value) {
    return String(value || '').normalize('NFC').replace(/[\u00a0\u202f]/gu, ' ')
      .replace(/[\u200b\ufeff]/gu, '')
      .replace(/(\p{L})[ \t]+(\p{M})/gu, '$1$2')
      .replace(/\bV[ \t]*\/[ \t]*v\b/giu, 'V/v')
      .replace(/^([ \t]*)S[ \t]+ố(?=[ \t]*[:：])/gimu, '$1Số')
      .replace(/\b(ngày|tháng|năm)([ \t]+)(\d(?:[ \t]+\d){1,3})(?=[ \t]*(?:tháng|năm|[,.;:]|$))/gimu,
        (_, label, gap, digits) => label + gap + digits.replace(/[ \t]/gu, ''))
      .replace(/[ \t]+([,.;:!?])/gu, '$1')
      .replace(/[ \t]{2,}/gu, ' ').normalize('NFC');
  }

  function layoutLine(atoms) {
    let text = '', right = null;
    for (const atom of [...atoms].sort((a, b) => a.x - b.x)) {
      if (!atom.t.trim()) continue;
      const glyph = atom.w / Math.max(1, [...atom.t.trim()].length);
      const gap = right === null ? 0 : atom.x - right;
      if (text && (atom.word || gap > Math.max(1.2, Math.min(3, glyph * .42)))) text += ' ';
      text += atom.t;
      right = atom.x + atom.w;
    }
    return normalizeText(text).trim();
  }

  function deadlines(pages, isValidDate, numbered = true) {
    const marker = /(?:thời hạn(?: hoàn thành| gửi(?: báo cáo| hồ sơ)?| nộp(?: báo cáo| hồ sơ)?)?|hạn (?:gửi(?: báo cáo| hồ sơ)?|nộp(?: báo cáo| hồ sơ)?|báo cáo|hoàn thành)|chậm nhất|không muộn hơn|đến hết|trước ngày|hạn đến|hoàn thành (?:vào|đến|trước) ngày|(?:nộp|gửi)(?: báo cáo| hồ sơ)? (?:đến|trước) ngày)\s*[:：]?\s*(?:là\s+)?(?:(?:[01]?\d|2[0-3])\s*(?:giờ|h|:)\s*(?:[0-5]\d\s*(?:phút)?)?\s+)?(?:trước ngày\s+|trong ngày\s+|vào ngày\s+|ngày\s+)?(?:(\d{1,2})\s*([/.-])\s*(\d{1,2})\s*\2\s*(20\d{2})|(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2}))(?![\d/])/giu;
    const fold = value => value.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,c=>c==='đ'?'d':'D');
    const foldedMarker = new RegExp(fold(marker.source), marker.flags);
    const results = [], seen = new Set();
    let scope = '';
    for (const [index, page] of pages.entries()) {
      let lines = [];
      const flush = () => {
        const block = lines.join(' ').trim();
        lines = [];
        for (const clause of block.split(/(?<=[;!?])\s+|(?<=\.)\s+(?=\p{Lu})/u)) {
          if (/^(?:[-–•]\s+|\d+(?:\.\d+)*[.)]\s+)?(?:Căn cứ|Theo (?:Công văn|Quyết định|Thông tư|Nghị định))/iu.test(clause)) continue;
          const normalized=fold(clause);
          const matches=normalized.length===clause.length?normalized.matchAll(foldedMarker):clause.matchAll(marker);
          for (const match of matches) {
            const date = [match[4] || match[7], (match[3] || match[6]).padStart(2, '0'), (match[1] || match[5]).padStart(2, '0')].join('-');
            if (!isValidDate(date)) continue;
            const excerpt = clause.slice(Math.max(0, match.index - 460), match.index + match[0].length + 140);
            const evidence = (numbered ? 'Trang ' + (index + 1) + ' · ' : '') + (scope ? '[' + scope + '] ' : '') + excerpt;
            const key = date + '|' + evidence;
            if (seen.has(key)) continue;
            seen.add(key);
            const before = /truoc ngay/iu.test(fold(match[0]));
            const clock = clause.slice(match.index,match.index+match[0].length).match(/(?:^|\s)([01]?\d|2[0-3])\s*(?:giờ|h|:)\s*([0-5]\d)?\s*(?:phút)?(?=\s*ngày|\s+\d{1,2}[/.-])/iu);
            const time = clock ? clock[1].padStart(2,'0')+':'+(clock[2]||'00') : '';
            const task = clause.slice(0, match.index).replace(/^[-–+•\s]+/u, '').trim().slice(0, 180);
            results.push({TenMoc: (scope ? scope + ' – ' : '') + (task || (before ? 'Trước ngày ' + date.split('-').reverse().join('/') : 'Hạn xử lý')).slice(0, 210), NgayHan: date, CanCu: evidence, Nguon: 'VAN_BAN', scope, task, before, time, relation: before?'TRUOC_NGAY':/den het/iu.test(fold(match[0]))?'DEN_HET':'HAN_NEU_RO'});
            if (results.length === 60) return;
          }
        }
      };
      for (const raw of String(page || '').normalize('NFC').split(/\r?\n/u)) {
        if (results.length >= 60) return results;
        const line = raw.trim();
        if (!line || /^\d{1,3}$/u.test(line)) continue;
        if (/^(?:Nơi nhận|Kính gửi)\s*:/iu.test(line)) {
          flush();
          scope = '';
          continue;
        }
        const group = line.match(/^(?:\d+(?:\.\d+)*[.)]\s+|[-–•]\s+)?(?:Đối với|Dành cho)\s+([^:]{1,140})\s*:?\s*(.*)$/iu)
          || line.match(/^(?:\d+(?:\.\d+)*[.)]\s+|[-–•]\s+)?((?:Các |Từng |Tổ |Phòng |Ban |Đơn vị |UBND |Công an )[\p{L}\p{N} ,–-]{1,120}):\s*(.*)$/u);
        if (group) {
          flush();
          scope = group[1].trim();
          if (group[2]) lines.push(group[2]);
          continue;
        }
        if (/^(?:\d+(?:\.\d+)*[.)]\s+|[IVX]+\.\s+)/u.test(line)) {
          flush();
          scope = '';
        } else if (/^[-–+•]\s+/u.test(line)) flush();
        lines.push(line);
      }
      if (results.length < 60) flush();
    }
    return results.slice(0, 60);
  }
  return {issuer, scanIssuer, needsRecognition, normalizeText, layoutLine, deadlines};
})();

/** Shared text analysis. Coordinates remain the responsibility of the PDF/OCR adapters. */
const V4DocumentRecognition = (() => {
  const normalize = V4OcrRules.normalizeText;
  const fold = value => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');
  const datePattern = String.raw`(?:\d{1,2}\s*tháng\s*\d{1,2}\s*năm\s*\d{4}|\d{1,2}\s*(?:/\s*\d{1,2}\s*/|-\s*\d{1,2}\s*-|\.\s*\d{1,2}\s*\.)\s*\d{4})`;
  function calendarDate(value) {
    const parts = value.match(/\d+/g);
    if (!parts || parts.length!==3) return '';
    const [day,month,year] = parts.join(' ').split(' ').map(Number);
    if(year<1000 || year>9999) return '';
    const date = new Date(Date.UTC(year,month-1,day));
    return date.getUTCFullYear()===year && date.getUTCMonth()===month-1 && date.getUTCDate()===day
      ? date.toISOString().slice(0,10) : '';
  }

  const defaultRules = Object.freeze({
    schema:1,version:0,minBuild:401600,maxBuild:401902,
    titleLabels:Object.freeze([]),issuerLabels:Object.freeze([]),repairDuplicateSeparator:true
  });
  let activeRules=defaultRules;
  function applyRulePack(pack){
    if(!pack||Object.keys(pack).length!==7||pack.schema!==1||
      !Number.isInteger(pack.version)||pack.version<1||pack.version>1000000||
      !Number.isInteger(pack.minBuild)||!Number.isInteger(pack.maxBuild)||
      pack.minBuild<401600||pack.minBuild>401902||pack.maxBuild<401902||pack.maxBuild>499999||
      typeof pack.repairDuplicateSeparator!=='boolean')return false;
    const valid=labels=>Array.isArray(labels)&&labels.length<=32&&new Set(labels).size===labels.length&&
      labels.every(value=>typeof value==='string'&&value.length<=56&&value===value.normalize()&&
        /^\p{Lu}+(?: \p{Lu}+){0,6}$/u.test(value));
    if(!valid(pack.titleLabels)||!valid(pack.issuerLabels)||pack.version<=activeRules.version)return false;
    activeRules=Object.freeze({...pack,titleLabels:Object.freeze(pack.titleLabels.slice()),
      issuerLabels:Object.freeze(pack.issuerLabels.slice())});
    return true;
  }

  function number(value) {
    const line = normalize(value).trim().replace(/[‐‑‒–—−]/gu,'-').replace(/[／⁄∕]/gu,'/');
    const match = line.match(/^số(?:\s*[:：.]\s*|\s+)(.+)$/iu);
    if(!match) return '';
    const parts = match[1].split(/([/-])/u).map(part=>part.trim());
    let joined = parts.map(part=>/^[\p{Lu}\d](?:\s+[\p{Lu}\d])+$/u.test(part) ? part.replace(/\s+/g,'') : part).join('').replace(/(^|[/-])QÐ(?=[/-]|$)/gu,'$1QĐ');
    // Only one duplicated identical separator, between nonempty tokens.
    // Keep mixed or repeated ambiguous separators invalid.
    const duplicates=[...joined.matchAll(/([/-])\1/gu)];
    if(activeRules.repairDuplicateSeparator&&duplicates.length===1&&!/[-/]{3}|\/-|-\//u.test(joined))
      joined=joined.replace(/([/-])\1/gu,'$1');
    if(!/^\d{1,7}[A-Z]?(?:[-/][\p{Lu}\d][\p{Lu}\d]{0,23}|[-/](?:TTg|CTr|TTr|PTr)){1,9}$/u.test(joined)) return '';
    if(!/[\p{Lu}]/u.test(joined.slice(joined.search(/[-/]/u)))) return '';
    return joined;
  }

  function signatureNumber(value, inNumberColumn){
    const raw=normalize(value).trim().replace(/[／⁄∕]/gu,'/');
    const match=raw.match(/^(\d{1,7})(\s*\/)?$/u);
    return match && (!match[2]||inNumberColumn) ? match[1] : '';
  }

  function decidePdfPage(text,geometry,isFirst,force){
    if(force)return {read:true,reason:'request'};
    if(V4OcrRules.needsRecognition(text))return {read:true,reason:'sparse-text'};
    if(!isFirst)return {read:false,reason:'usable-text'};
    const data=sourceMetadata(text,geometry);
    if(data.contested.length)return {read:true,reason:'conflicting-header'};
    const complete=['SoKyHieu','NgayBanHanh','CoQuan','TrichYeu'].every(key=>Boolean(data[key]));
    return {read:!complete,reason:complete?'complete-header':'missing-header'};
  }

  function issueDate(value) {
    const line=normalize(value).trim()
      .replace(/\bngay(?=\s*\d)/giu,'ngày')
      .replace(/\bthang(?=\s*\d)/giu,'tháng')
      .replace(/\bnam(?=\s*\d)/giu,'năm')
      .replace(/(năm\s+)((?:\d\s*){4})(?=[.]?$)/iu,(_,label,digits)=>label+digits.replace(/\s/g,''))
      .replace(/(tháng\s+)(\d)\s+(\d)(?=\s+năm)/iu,'$1$2$3')
      .replace(/(ngày\s+)(\d)\s+(\d)(?=\s+tháng)/iu,'$1$2$3');
    if(/^(?:căn cứ|theo|công văn|quyết định|thực hiện|ký số|ngày ký|ngày đến|ngày nhận|thời gian ký|ký bởi|ký điện tử)(?=[\s,:.]|$)/iu.test(line)) return '';
    if(/^(?:can cu|theo|cong van|quyet dinh|thuc hien|ky so|ngay ky|ngay den|ngay nhan|thoi gian ky|ky boi|ky dien tu)(?=[\s,:.]|$)/u.test(fold(line))) return '';
    const match=line.match(new RegExp(String.raw`^(?:[\p{L} .–-]{2,80},\s*)?ngày\s*(`+datePattern+String.raw`)\s*[.]?$`,'iu'));
    return match ? calendarDate(match[1]) : '';
  }

  const title = /^(?:CƯƠNG LĨNH(?: CHÍNH TRỊ)?|ĐIỀU LỆ(?: ĐẢNG)?|CHIẾN LƯỢC|NGHỊ QUYẾT(?: LIÊN TỊCH)?|QUYẾT ĐỊNH|CHỈ THỊ|KẾT LUẬN|QUY CHẾ|QUY ĐỊNH|THÔNG TRI|HƯỚNG DẪN|THÔNG BÁO|THÔNG CÁO|TUYÊN BỐ|LỜI KÊU GỌI|BÁO CÁO|KẾ HOẠCH|QUY HOẠCH|CHƯƠNG TRÌNH|ĐỀ ÁN|PHƯƠNG ÁN|DỰ ÁN|TỜ TRÌNH|CÔNG VĂN|BIÊN BẢN|GIẤY (?:GIỚI THIỆU|CHỨNG NHẬN|ĐI ĐƯỜNG|NGHỈ PHÉP|MỜI|ỦY QUYỀN|BIÊN NHẬN)|PHIẾU (?:CHUYỂN|GỬI|TRÌNH|BÁO)|THƯ (?:CÔNG|MỜI)|HỢP ĐỒNG|BẢN GHI NHỚ|BẢN THỎA THUẬN|ĐIỆN CÔNG ĐIỆN|CÔNG ĐIỆN|BẢN CAM KẾT|NGHỊ ĐỊNH|THÔNG TƯ|LUẬT|SAO Y|SAO LỤC|TRÍCH SAO)$/iu;
  const foldedTitle = new RegExp(fold(title.source),title.flags);
  function isTitle(value){
    const label=String(value||'').trim().replace(/[.:]+$/u,'');
    return title.test(label)||foldedTitle.test(fold(label))||activeRules.titleLabels.some(value=>fold(value)===fold(label));
  }
  function repairIssuerLabels(value){
    // Fold only known labels in the issuer role. Keep names and locality characters as read.
    const labels=[
      ['dang uy','ĐẢNG ỦY'],['chi bo','CHI BỘ'],['uy ban','ỦY BAN'],
      ['mat tran','MẶT TRẬN'],['to quoc','TỔ QUỐC'],['ban thuong truc','BAN THƯỜNG TRỰC']
    ];
    const raw=String(value||'').normalize('NFC');
    const folded=fold(raw);
    if(folded.length!==raw.length)return raw;
    const names=new Map(labels);
    const pattern=/(?:^|\s)(dang uy|chi bo|uy ban|mat tran|to quoc|ban thuong truc)(?=\s|$)/gu;
    let output=raw;
    for(const match of [...folded.matchAll(pattern)].reverse()){
      const token=match[1], at=match.index+match[0].length-token.length;
      const prefix=folded.slice(0,at).trim();
      if(token==='to quoc'&&!/mat tran$/u.test(prefix))continue;
      if(token==='mat tran'&&prefix&&!/^(?:ban thuong truc )?uy ban(?: trung uong)?$/u.test(prefix))continue;
      if(!['to quoc','mat tran'].includes(token)&&prefix&&!(token==='uy ban'&&prefix==='ban thuong truc'))continue;
      output=output.slice(0,at)+names.get(token)+output.slice(at+token.length);
    }
    return output;
  }

  const subjectStop=/^(?:Kính\s+gửi|Căn\s+cứ|Theo\s+đề\s+nghị|Nơi\s+nhận|Điều\s+\d+|[IVX]+[.)]\s|\d+[.)]\s|Số\s*[:：]|Kèm\s+theo|Ký\s+bởi)(?:\s|[.:;]|$)/iu;
  function issuerFromHeader(input){
    const lines=input.map(line=>normalize(line).trim()
      .replace(/\s+(?:CỘNG HÒA XÃ HỘI.*|ĐẢNG CỘNG SẢN VIỆT NAM.*)$/iu,'')
      .replace(/\s+CỘNG$/u,'')).filter(Boolean);
    const names=lines.map(fold);
    const local=names.findIndex(name=>/^uy ban mat tran to quoc(?:$| viet nam)/u.test(name));
    const central=names.findIndex((name,i)=>name==='uy ban trung uong'&&/^mat tran to quoc viet nam$/u.test(names[i+1]||''));
    if(central>=0||local>=0){
      const start=central>=0?central:local;
      const concat=central>=0||names[start]==='uy ban mat tran to quoc';
      const next=names[start+1]||'';
      const label=concat&&/^(?:mat tran to quoc|viet nam)/u.test(next)?lines[start]+' '+lines[start+1]:lines[start];
      const continuation=lines[start+(concat?2:1)]||'';
      const locality=/^(?:TỈNH|THÀNH PHỐ|XÃ|PHƯỜNG|ĐẶC KHU)\s/u.test(continuation)?' '+continuation:'';
      const committee=names.slice(start+1,start+4).includes('ban thuong truc')?'BAN THƯỜNG TRỰC ':'';
      return repairIssuerLabels(committee+label+locality);
    }
    const youth=names.findIndex(name=>/^doan tncs/u.test(name));
    if(youth>=0){
      const role=lines.slice(0,youth).reverse().find(line=>/^BAN (?:CHẤP HÀNH|THƯỜNG VỤ|BÍ THƯ)(?:\s|$)/u.test(line));
      return role?role+' '+lines[youth]:lines[youth];
    }
    const sectors=lines.filter(line=>line===line.toLocaleUpperCase('vi')&&
      /^(?:TRƯỜNG|HỌC VIỆN|VIỆN|BỆNH VIỆN|LIÊN ĐOÀN|TRUNG TÂM|HỘI)\s/u.test(line));
    const partyChild=names.findIndex(name=>/^(?:dang uy|chi bo)\s/u.test(name));
    const detected=partyChild>=0?lines[partyChild]:V4OcrRules.scanIssuer(lines);
    if(detected&&(!sectors.length||lines.lastIndexOf(detected)>=lines.lastIndexOf(sectors.at(-1))||!lines.includes(detected)))return repairIssuerLabels(detected);
    return sectors.at(-1)||lines.find(line=>activeRules.issuerLabels.some(prefix=>line.startsWith(prefix+' ')))||lines.find(line=>/^(?:CHÍNH PHỦ|QUỐC HỘI|BAN CHẤP HÀNH TRUNG ƯƠNG|THỦ TƯỚNG CHÍNH PHỦ|ỦY BAN THƯỜNG VỤ QUỐC HỘI)$/u.test(line))||'';
  }

  function subjectFromLines(lines, start) {
    const heading=lines[start]||'';
    const letter=/^(?:V\/v|Về việc)\s/iu.test(heading);
    if(!letter&&!isTitle(heading))return '';
    const parts=letter?[heading.replace(/^(?:V\/v|Về việc)\s*/iu,'')]:[];
    for(const line of lines.slice(start+1,start+4)){
      if(subjectStop.test(line)||isTitle(line)||/^[*_.—–-]{2,}$/u.test(line)||issueDate(line))break;
      // Without layout, a new capitalized sentence is ambiguous; keep the first line.
      if(parts.length&&/^[\p{Lu}\d]/u.test(line))break;
      parts.push(line);
      if(/[.!?;:]$/u.test(line))break;
    }
    return parts.join(' ').trim().slice(0,240);
  }

  function header(raw) {
    const lines=[];
    for(const part of normalize(raw).split(/\r?\n/u).map(s=>s.trim()).filter(Boolean).slice(0,40)){
      // An explicit V/v marker separates the subject even when the PDF omits a space.
      const marker=part.search(/V\/v\s+(?=\p{L})/u);
      if(marker>0 && number(part.slice(0,marker)))lines.push(part.slice(0,marker),part.slice(marker));
      else lines.push(part);
    }
    const boundary=lines.findIndex(line=>isTitle(line)||/^(?:V\/v\s|Về việc\s|Kính gửi\s*:|Căn cứ\s|Điều\s+1[.:])/iu.test(line));
    const zone=(boundary<0?lines:lines.slice(0,boundary)).slice(0,18);
    const numbers=[],dates=[];
    for(let index=0;index<zone.length;index++){
      const line=zone[index].split(/\s+(?=(?:[\p{L} .-]+,\s*)?ngày\s+\d)/iu)[0];
      if(/^số(?:\s*[:：.]|\s)/iu.test(line)){
        let candidate=line;
        let code=number(candidate);
        for(const next of zone.slice(index+1,index+6)){
          if(code&&!/^[-/]/u.test(next))break;
          if(!/^[\p{Lu}\d/-]+$/u.test(next)&&!['TTg','CTr','TTr','PTr'].includes(next))break;
          candidate+=' '+next;
          code=number(candidate);
        }
        if(code)numbers.push(code);
      }
      const signedDate=/(?:ky so|ky dien tu|ngay ky|thoi gian ky|ky boi)\s*[:,]?\s*ngay\s+\d/u.test(fold(zone[index]));
      let date=signedDate?'':issueDate(zone[index]) || issueDate(zone[index].replace(/^số.*?\s+(?=ngày\s+\d)/iu,''));
      if(!date && !signedDate && /^số(?:\s*[:：.]|\s)/iu.test(zone[index])) {
        const mixed=zone[index].match(/^(.*?)[ \t]+([\p{L} .–-]{2,80},\s*ngày\s+.+)$/iu);
        if(mixed && number(mixed[1]) && !/(?:ký số|ký điện tử|ngày ký|thời gian ký|ký bởi)/iu.test(mixed[2])) date=issueDate(mixed[2]);
      }
      // Join only date-shaped continuation lines inside the first-page header.
      if(!date && !signedDate && /(?:^|,\s*)ngày(?:\s|$)/iu.test(zone[index])){
        let fragment=zone[index];
        for(const next of zone.slice(index+1,index+7)){
          if(!/^(?:[0-9\s.,/-]|tháng|năm)+$/iu.test(next))break;
          fragment+=' '+next;
          date=issueDate(fragment);
          if(date)break;
        }
      }
      if(date) dates.push(date);
    }
    const unique = values => [...new Set(values)];
    const codes=unique(numbers), days=unique(dates);
    const issuer=issuerFromHeader(zone);
    const signatures=fold(zone.join(' '));
    const code=codes.length===1?codes[0]:'';
    const front=/mat tran to quoc|mttq/u.test(fold(issuer)) && /mtt[qw]/iu.test(code);
    const party=/dang cong san viet nam/u.test(signatures) && (/^\d+[A-Z]?-/u.test(code)||/dang (?:uy|bo)/u.test(fold(issuer)));
    const state=/cong hoa xa hoi chu nghia viet nam/u.test(signatures) && Boolean(issuer && code);
    const joint=/\b(?:liên tịch|phối hợp liên ngành)\b/iu.test(lines[boundary]||'');
    const copy=lines.slice(0,18).some(line=>/^(?:SAO Y|SAO LỤC|TRÍCH SAO)(?:\s+BẢN\s+CHÍNH)?$/u.test(line));
    const subject=subjectFromLines(lines,boundary);
    const issuers=joint?zone.filter(line=>/^(?:BỘ|SỞ|BAN|ỦY BAN|VĂN PHÒNG|LIÊN ĐOÀN|HỘI)\s/u.test(line)&&
      line===line.toLocaleUpperCase('vi')):[];
    const jointIssuer=issuers.length===2?issuers.map(repairIssuerLabels).join(' – '):issuer;
    return {SoKyHieu:code,NgayBanHanh:days.length===1?days[0]:'',CoQuan:jointIssuer,TrichYeu:subject,
      system:copy?'BAN_SAO':joint?'LIEN_TICH':front?'MTTQ':party?'DANG':state?'NHA_NUOC':'CHUA_XAC_DINH',
      contested:[...(codes.length>1?['SoKyHieu']:[]),...(days.length>1?['NgayBanHanh']:[])]};
  }

  // Validation TEST: structural evidence is a reason to review, never a reason to invent a code.
  function numberReview(code, raw, issuer) {
    if (!code) return '';
    const tokens=code.split(/[-/]/u);
    if (/^\d+[IOl]$/u.test(tokens[0])) return 'Phần số có ký tự dễ nhầm với chữ số; đối chiếu bản gốc ('+code+').';
    const lines=normalize(raw).split(/\r?\n/u).map(s=>s.trim()).filter(Boolean).slice(0,40);
    const type=lines.find(isTitle)||'';
    const heading=fold(type).replace(/[.:]+$/u,'');
    const expected=new Map([['nghi quyet','NQ'],['quyet dinh','QĐ'],['to trinh','TTr'],['chuong trinh','CTr']]).get(heading);
    const near=new Map([['NO','NQ'],['QD','QĐ'],['TTI','TTr'],['TTR','TTr']]);
    const kind=tokens[1]?.match(/^\d{4}$/u)?tokens[2]:tokens[1];
    if (expected && near.get(kind)===expected && kind!==expected)
      return 'Ký hiệu loại văn bản không khớp tiêu đề; đối chiếu bản gốc ('+code+').';
    const unit=fold(issuer||'');
    if (/^(?:dang uy|chi bo)\b/u.test(unit)&&tokens.at(-1)==='DU')
      return 'Ký hiệu cơ quan có thể mất nét chữ Đ; đối chiếu bản gốc ('+code+').';
    if (/mat tran to quoc|mttq/u.test(unit)&&tokens.includes('MTTO'))
      return 'Ký hiệu cơ quan có thể nhầm O/Q; đối chiếu bản gốc ('+code+').';
    if (/trung tam y te/u.test(unit)&&tokens.includes('TTVT'))
      return 'Ký hiệu cơ quan có thể nhầm ký tự; đối chiếu bản gốc ('+code+').';
    return '';
  }
  function validateOcrMetadata(result, raw, geometry) {
    const reason=numberReview(result.SoKyHieu,raw,result.CoQuan);
    const origin=result.origins?.SoKyHieu||'';
    if (!reason || !(geometry?.source==='ocr-header'||origin==='ocr-header'||(geometry?.textSource==='ocr-header'&&origin==='text-header'))) return result;
    return {...result,SoKyHieu:'',contested:[...new Set([...result.contested,'SoKyHieu'])],
      origins:{...result.origins,SoKyHieu:'review'},reviewReasons:{...result.reviewReasons,SoKyHieu:reason}};
  }
  function metadata(raw, geometry) {
    const text=header(raw);
    const fields=['SoKyHieu','NgayBanHanh','CoQuan','TrichYeu'];
    const origins={};
    if(!geometry)return {...text,origins:Object.fromEntries(fields.map(key=>[key,text[key]?'text-header':text.contested.includes(key)?'conflict':'missing']))};
    const result={...text,origins,contested:[...new Set([...(geometry.contested||[]),...text.contested])]};
    if(!geometry.SoKyHieu&&geometry.unverified?.includes('SoKyHieu')&&(geometry.source==='ocr-header'||geometry.textSource==='ocr-header'))result.contested.push('SoKyHieu');
    for(const key of fields){
      const evidence=key==='TrichYeu' ? geometry.TrichYeuCenter||geometry[key] : geometry[key];
      if((key==='SoKyHieu'||key==='NgayBanHanh') && evidence && text[key] && evidence!==text[key]){
        result.contested.push(key);
      }
      const value=result.contested.includes(key)?'':evidence||text[key]||'';
      result[key]=key==='TrichYeu'?value.replace(/^Về việc\s+/iu,''):value;
      origins[key]=result.contested.includes(key)?'conflict':evidence?(geometry.origins?.[key]||geometry.source||'layout'):
        text[key]?'text-header':'missing';
    }
    return validateOcrMetadata(result,raw,geometry);
  }

  // Direct source readings are kept separate from matching and calendar conversion.
  function sourceHeader(raw){
    const lines=String(raw||'').split(/\r?\n/u).slice(0,40);
    const boundary=lines.findIndex(line=>isTitle(line)||/^\s*(?:V\s*\/\s*v\b|Về việc\s|Kính gửi\s*:|Căn cứ\s|Điều\s+1[.:])/iu.test(line));
    const zone=(boundary<0?lines:lines.slice(0,boundary)).slice(0,18);
    const values={SoKyHieu:[],NgayBanHanh:[],CoQuan:[],TrichYeu:[]};
    for(let i=0;i<zone.length;i++){
      const line=zone[i];
      const label=line.match(/^\s*(?:s[ \t]*ố(?:\s*[:：.]\s*|\s+|$)|so\s*[:：]\s*)(.*)$/iu);
      if(label){
        let code=label[1].split(/\s+[^\d,/]{2,60},\s*ng[aà]y(?=\s*\d)|V\s*\/\s*v\s+(?=\p{L})/iu)[0].trim();
        for(const next of zone.slice(i+1,i+6)){
          const part=next.trim();
          if(!part || (code && !/^[-/]/u.test(part) && !/[/-]$/u.test(code)))break;
          if(!/^[\p{L}\d/-]+$/u.test(part))break;
          code+=part;
        }
        if(code&&!/^\s*[-/–]/u.test(code))values.SoKyHieu.push(code);
      }
      const folded=fold(line);
      if(/(?:ky so|ky dien tu|ngay ky|thoi gian ky|ky boi|ngay den|ngay nhan|tiep nhan)|^\s*(?:can cu|theo|han|thuc hien)\b/u.test(folded))continue;
      const prefix=line.match(/^\s*(?:[\p{L} .–-]{2,80},\s*)?(?=ng[aà]y(?:\s|\d|$)|\d{1,2}\s*[-/.])/iu);
      if(!prefix)continue;
      let rawDate=line.slice(prefix[0].length).trimEnd();
      for(const next of zone.slice(i+1,i+7)){
        if(!/^(?:[\d\s./-]|thang|nam)+$/iu.test(fold(next)))break;
        if(issueDate(fold(rawDate).replace(/^ngay/u,'ngày').replace(/thang/giu,'tháng').replace(/nam/giu,'năm')))break;
        rawDate+='\n'+next;
      }
      const normalized=fold(rawDate).replace(/\s+/gu,' ').replace(/^ngay/iu,'ngày').replace(/thang/giu,'tháng').replace(/nam/giu,'năm');
      const iso=issueDate(normalized)||(/^[\d. /-]+$/u.test(normalized)?issueDate('ngày '+normalized):'');
      if(iso||/^(?:ngày|tháng|năm|[\d\s./-])+$/iu.test(normalized))values.NgayBanHanh.push({raw:rawDate,iso});
    }
    const heading=lines[boundary]?.trim()||'';
    const letter=heading.match(/^(?:V\s*\/\s*v|Về việc)\s+(.+)$/iu);
    if(letter||isTitle(heading)){
      const parts=letter?[letter[1]]:[];
      for(const line of lines.slice(boundary+1,boundary+4).map(x=>x.trim())){
        if(!line||subjectStop.test(line)||isTitle(line)||issueDate(line))break;
        if(parts.length&&/^[\p{Lu}\d]/u.test(line))break;
        parts.push(line);
        if(/[.!?;:]$/u.test(line))break;
      }
      if(parts.length)values.TrichYeu.push(parts.join(' '));
    }
    const issuer=issuerFromHeader(zone);
    const exact=zone.map(line=>line.trim()).filter(line=>line&&fold(normalize(line))===fold(normalize(issuer)));
    if(exact.length===1)values.CoQuan.push(exact[0]);
    return values;
  }
  function sourceMetadata(raw,geometry){
    const result=metadata(raw,geometry);
    const direct=!geometry||geometry.source==='pdf-layout'&&geometry.textSource!=='ocr-header';
    const readings=geometry?.sourceReadings||sourceHeader(raw);
    const records={};
    for(const key of ['SoKyHieu','NgayBanHanh','CoQuan','TrichYeu']){
      const legacy=result[key];
      const block=key==='CoQuan'?geometry?.issuerBlock:null;
      const options=block?[block.raw]:readings[key]||[];
      const candidates=[...new Set(options.map(value=>value.raw??value))];
      const found=options[0];
      const authoritative=direct&&candidates.length===1;
      const signedDate=key==='NgayBanHanh'&&result.origins[key]==='signature-slot'&&/^ng[aà]y\s+th[aá]ng/u.test(found?.raw||'')?legacy:'';
      const normalized=key==='NgayBanHanh'?(found?.iso||signedDate):legacy;
      const sourceConflict=geometry?.contested?.includes(key);
      if(direct&&!block&&candidates.length&&!(key==='TrichYeu'&&geometry?.TrichYeuCenter)&&!(key==='CoQuan'&&legacy&&legacy!==candidates[0]&&geometry)){
        result[key]=authoritative&&!sourceConflict?(key==='NgayBanHanh'?normalized:candidates[0]):'';
        result.contested=result.contested.filter(field=>field!==key);
        if(!result[key])result.contested.push(key);
      }
      if(block?.needsOcr&&!block.fromOcr){
        result[key]='';
        result.contested.push(key);
      }
      records[key]={raw:candidates.length===1?candidates[0]:'',normalized:key==='NgayBanHanh'?result[key]:key==='SoKyHieu'&&candidates.length===1?
        candidates[0].normalize('NFC').replace(/\s+/gu,''):legacy,
        evidence:{candidates,...(block?{lines:block.raw.split('\n'),context:block.context,confidence:block.confidence}:{}),source:block?(block.fromOcr?'ocr-layout-block':'layout-block'):authoritative?(geometry?.sourceOrigins?.[key]||geometry?.source||'document-text'):result.origins?.[key],
          status:result.contested.includes(key)?'review':result[key]?'recognized':'missing',
          ...(geometry?.sourceOrigins?.[key]==='pdf-rendered-object'?{
            objects:geometry.sourceAtoms.filter(atom=>atom.key===key).map(atom=>({
              value:atom.str,confidence:atom.confidence,x:atom.transform[4],y:atom.transform[5],width:atom.width
            }))
          }:{})}};
    }
    return {...result,records};
  }

  function timeEvidence(pages, numbered){
    const hints=[];
    const pattern=/(?:(?:trong\s+(?:vòng\s+|thời hạn\s+)?|hết\s+thời hạn\s+|sau\s+)\d+\s*(?:\([^()\n]{1,42}\)\s*)?(?:ngày(?:\s+làm việc)?|tuần|tháng|quý|năm)|(?:kể từ|tính từ)\s+(?:ngày|khi)|(?:định kỳ|hằng|hàng)\s*(?:ngày|tuần|tháng|quý|năm)|thường xuyên|(?:trong|đến hết|trước)\s+(?:quý|tháng|giai đoạn)\s*\S+|(?:gia hạn|điều chỉnh thời hạn)|(?:chậm nhất|trước ngày|hạn đến)\s+(?:ngày\s*)?\d{1,2}[/-]\d{1,2}(?![\d/-]))/iu;
    for(const [page,text] of pages.entries()){
      const clauses=normalize(text).split(/\n\s*\n|(?<=[;.!?])\s+(?=\p{L})/u);
      for(const clause of clauses){
        const flat=clause.replace(/\s+/gu,' ').trim();
        if(!pattern.test(flat)||/^(?:Căn cứ|Theo (?:Công văn|Nghị định|Quyết định))/iu.test(flat))continue;
        const pos=flat.search(pattern);
        hints.push({status:/thường xuyên|định kỳ|hằng|hàng/iu.test(flat)?'KHONG_CO_NGAY_CU_THE':'THIEU_CAN_CU_TINH_HAN',
          page:numbered?page+1:null, evidence:flat.slice(Math.max(0,pos-220),pos+420)});
      }
    }
    return hints;
  }

  function tableEvidence(pages,numbered){
    const deadlines=[],hints=[],prose=[];
    for(const [page,text] of pages.entries()){
      let columns=null;
      const remainder=[];
      for(const raw of String(text||'').split(/\r?\n/u)){
        const cells=raw.trim().replace(/^\||\|$/gu,'').split(/\||\t+/u).map(v=>normalize(v).trim());
        if(cells.length<2){columns=null;remainder.push(raw);continue;}
        if(cells.every(v=>/^[-: ]+$/u.test(v)))continue;
        const heads=cells.map(fold);
        const task=heads.findIndex(v=>/^(?:nhiem vu|noi dung(?: cong viec| thuc hien| nhiem vu)?|cong viec)$/u.test(v));
        const due=heads.findIndex(v=>/^(?:thoi han(?: hoan thanh| thuc hien)?|han(?: xu ly| hoan thanh)|ngay han)$/u.test(v));
        if(task>=0&&due>=0){
          columns={task,due,count:cells.length,owner:heads.findIndex(v=>/^(?:chu tri|don vi(?: chu tri| thuc hien)?|nguoi phu trach)$/u.test(v))};
          continue;
        }
        if(!columns||columns.count!==cells.length||!cells[columns.task]||!cells[columns.due]){remainder.push(raw);continue;}
        const source=(numbered?'Trang '+(page+1)+' · ':'')+cells.join(' | ');
        const value=cells[columns.due];
        const marker=value.match(/^(trước ngày|đến hết(?: ngày)?|chậm nhất(?: ngày)?|ngày)\s+/iu);
        const bare=marker?value.slice(marker[0].length):value;
        const date=issueDate('ngày '+bare);
        if(!date){
          hints.push({status:'THIEU_CAN_CU_TINH_HAN',page:numbered?page+1:null,evidence:cells.join(' | ').slice(0,900)});
          continue;
        }
        const scope=cells[columns.owner]||'', taskText=cells[columns.task];
        const before=fold(marker?.[1]||'').startsWith('truoc');
        deadlines.push({TenMoc:[scope,taskText].filter(Boolean).join(' – ').slice(0,210),
          NgayHan:date,CanCu:source.slice(0,1500),task:taskText,scope,before,time:'',
          relation:before?'TRUOC_NGAY':fold(marker?.[1]||'').startsWith('den het')?'DEN_HET':'HAN_NEU_RO'});
      }
      prose.push(remainder.join('\n'));
    }
    return {deadlines,hints,prose};
  }

  function analyze(pages, numbered = true) {
    const tables=tableEvidence(pages,numbered);
    const items=V4OcrRules.deadlines(tables.prose,
      value=>calendarDate(value.split('-').reverse().join('/'))===value,numbered).concat(tables.deadlines);
    const deadlines=items.slice(0,60).map(item=>({...item,status:'CAN_XAC_NHAN'}));
    const hints=timeEvidence(tables.prose,numbered).concat(tables.hints);
    return {deadlines,hints,limitReached:items.length>=60,
      status:deadlines.length?'CAN_XAC_NHAN':hints.length?'CHUA_DU_CAN_CU':pages.some(page=>/\p{L}/u.test(page))?'KHONG_TIM_THAY_HAN':'KHONG_DOC_DUOC'};

  }
  return {number, numberReview, issueDate, header, metadata, sourceHeader, sourceMetadata, analyze, issuerFromHeader, isTitle, subjectStop, repairIssuerLabels, signatureNumber, decidePdfPage, applyRulePack, ruleVersion:()=>activeRules.version};
})();

(function () {
  'use strict';

  function upgradeShellV304(){
    if(document.querySelector('.svg-sprite'))return; // Index.html mới đã có vỏ và CSS.
    var old=document.querySelector('.shell');if(!old)return;
    var unit=(old.querySelector('.brand strong')||{}).textContent||'Đơn vị sử dụng';
    var theme=document.createElement('style');theme.id='theme-v304';
    theme.textContent="\n/* ============================================================\n   V3.0.4 — XANH THAN ĐIỀU HÀNH. CSS thuần, không tải framework.\n   Giữ nguyên các ID, form, API; chỉ thay đổi lớp trình bày.\n   ============================================================ */\n:root{--ink:#eaf3ff;--navy:#081b38;--teal:#3b8fff;--sea:#102d53;--bg:#07162f;--border:#2a4164;--muted:#a4b9d7;--red:#ff6879;--orange:#ffba59;--ok:#49d99a;--shadow:0 12px 32px rgba(0,7,28,.16)}\nhtml{font-size:14px}.brand strong{color:#f7fbff!important}body{background:#07162f;color:var(--ink);font-family:system-ui,-apple-system,\"Segoe UI\",Arial,sans-serif}\n.svg-sprite{position:absolute;width:0;height:0;overflow:hidden;pointer-events:none}\n.ico{width:20px;height:20px;flex-shrink:0;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;vertical-align:middle}\n.shell{align-items:stretch;min-height:100dvh}\n.side{width:236px;min-height:100dvh;position:sticky;top:0;align-self:flex-start;background:linear-gradient(170deg,#102d5b 0%,#0a1c3a 58%,#102e5b 100%);border-right:1px solid #23436b;padding:25px 12px 20px;color:#eef6ff}\n.brand{padding:0 11px 24px;gap:12px;align-items:flex-start}.brand .mark{width:45px;height:45px;display:grid;place-items:center;border-radius:12px;background:linear-gradient(135deg,#187dff,#1151a5);box-shadow:0 6px 20px #167df544;color:#fff}.brand .mark .ico{width:29px;height:29px}\n.brand strong{font-size:16px;line-height:1.3;letter-spacing:-.25px}.brand small{display:block;margin-top:6px;max-width:140px;white-space:normal;line-height:1.3;color:#b7cde8;font-size:11px}\n.navigation{display:grid;gap:4px}.navbtn{font-size:13px;letter-spacing:.1px;padding:12px 14px;margin:0;font-weight:650;color:#d9e7fb;border-radius:11px;gap:13px}.navbtn .ico{width:19px;height:19px}\n.navbtn:hover,.navbtn.active{background:linear-gradient(100deg,#1678f6,#1452b2);color:#fff}.navbtn.active{box-shadow:0 8px 20px rgba(0,70,183,.28)}\n.sidefoot{border:0;color:#8eadd9;line-height:1.65;font-size:10px;padding:15px 10px}.sidefoot strong{color:#b6d2f5;font-size:11px}.sidebar-emblem{display:block;font-size:42px;line-height:1.4;opacity:.3;margin-bottom:6px}\n.main{min-width:0;background:radial-gradient(ellipse at 50% 0,#122f5a 0,#081c3a 38%,#07162f 76%)}\n.topbar{padding:17px clamp(18px,2.4vw,34px);min-height:89px;gap:18px;background:#0b1d3bcf;border-bottom:1px solid #28436a;flex-wrap:wrap}\n.topbar h1{font-size:21px;letter-spacing:-.55px;color:#f5f9ff;margin:2px 0 0}.topbar .desc{font-size:11px;color:#b3c8e8;margin:5px 0 0}.header-eyebrow{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:#65b7ff}.mid-dot{color:#708dae}\n.header-actions{display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-wrap:wrap}.topsearch{display:flex;align-items:center;gap:9px;width:min(310px,30vw);min-width:175px;background:#172b4d;border:1px solid #314b6d;border-radius:11px;padding:8px 11px;color:#b9ccdf;box-shadow:inset 0 1px 1px #ffffff08}\n.topsearch .ico{width:18px;height:18px}.topsearch input{flex:1;width:80px;min-width:50px;border:0;outline:0;background:transparent;color:#eef5ff;box-shadow:none!important;font-size:12px}.topsearch input::placeholder{color:#b6c5dd}.key-hint{white-space:nowrap;font-size:10px;padding:4px 5px;border-radius:5px;background:#304563;color:#d2e0f1}\n.today-head{border:1px solid #2a4972;background:#152c51;border-radius:10px;color:#b4d2f4;font-size:11px;padding:10px 11px;white-space:nowrap}\n.btn{background:#176be6;border-color:#287cf1;color:#fff;min-height:39px;border-radius:10px;box-shadow:none}.btn:hover{background:#217cf5;filter:none}.btn.secondary{background:#173252;border-color:#385678;color:#d9eaff}.btn.secondary:hover{background:#244466}.btn.danger{color:#ffb4bd;border-color:#7b4053;background:#4d203a}\n.content{max-width:1610px;margin:0 auto;padding:24px clamp(17px,2.4vw,34px) 50px;animation:fade-content .16s ease both}\n@keyframes fade-content{from{opacity:.87;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}\n.card{background:linear-gradient(160deg,#172e53,#102342);border:1px solid #2c4468;box-shadow:0 8px 24px #00000013;border-radius:17px;color:#ebf4ff}\n.panel{padding:19px;margin-top:0}.panel h2,.panelhead h2{color:#eff7ff;font-size:16px;font-weight:760}.panel p{color:#aec1da}.panelhead{margin-bottom:15px;flex-wrap:wrap}.panelhead .btn{font-size:11px}\n.stats{grid-template-columns:repeat(4,minmax(0,1fr));gap:15px;margin:0 0 20px}\nbutton.stat.stat-link{min-height:162px;padding:22px 20px 17px;border:1px solid #ffffff1e;color:#fff;box-shadow:0 9px 24px #020d2470;position:relative;isolation:isolate;transition:transform .16s ease,box-shadow .16s ease}\nbutton.stat.stat-link:hover{transform:translateY(-3px);box-shadow:0 13px 26px #020d24a0}\nbutton.stat.stat-link:focus-visible{outline:3px solid #d3e7ff;outline-offset:3px}\nbutton.stat.stat-link .acc{display:none}\nbutton.stat.stat-link.total{background:linear-gradient(130deg,#268cf9,#064bb2)}\nbutton.stat.stat-link.processing{background:linear-gradient(130deg,#f8ab21,#b9670c)}\nbutton.stat.stat-link.urgent{background:linear-gradient(130deg,#f44e64,#ac283e)}\nbutton.stat.stat-link.done{background:linear-gradient(130deg,#19b777,#087047)}\n.stat .stat-top{display:flex;align-items:center;gap:13px}.stat .stat-icon{width:43px;height:43px;border-radius:12px;background:#ffffff22;display:grid;place-items:center}.stat .stat-icon .ico{width:24px;height:24px}\nbutton.stat.stat-link .lbl{font-size:13px;color:#fff;opacity:.98;font-weight:750}\nbutton.stat.stat-link .num{font-size:35px;color:#fff;font-weight:850;margin:8px 0 2px;line-height:1.06}\nbutton.stat.stat-link .hint{color:#fff;font-size:11px;opacity:.92;margin-top:7px;line-height:1.4}\nbutton.stat.stat-link .hint:after{content:''}button.stat.stat-link::before,button.stat.stat-link::after{content:none!important;display:none!important}\n.stat .stat-watermark{position:absolute;right:11px;bottom:14px;opacity:.12;z-index:-1}.stat .stat-watermark .ico{width:87px;height:87px;stroke-width:1.4}\n.dashboard-layout{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(350px,1fr);gap:17px;align-items:start}.dashboard-side{display:grid;gap:17px;min-width:0}\n.dashboard-main{min-width:0;min-height:380px}.panel-link{font-size:12px;color:#85ccff;background:none;border:0;font-weight:650;padding:5px;cursor:pointer}.panel-link:hover{text-decoration:underline;color:#fff}\n.tbl{min-width:610px}.tbl th{background:#243d64;color:#dceafa;font-size:11px;text-transform:none;letter-spacing:0;border-bottom:1px solid #36527b;padding:13px 12px}.tbl th:first-child{border-radius:9px 0 0 9px}.tbl th:last-child{border-radius:0 9px 9px 0}\n.tbl td{color:#e9f2fd;border-bottom:1px solid #2b4363;font-size:12px;padding:14px 12px}.tbl tbody tr:hover{background:#1c3a63}.tbl .idline{color:#a9bad3}\n.titlelink{color:#ecf4ff;font-weight:680}.titlelink:hover{color:#86ceff}\n.pill{font-size:10px;padding:5px 9px}.pill.bad{background:#7b283d;color:#ffd5dc}.pill.warn{background:#704919;color:#ffe2a8}.pill.ok{background:#135c47;color:#adffd7}.pill.soft{background:#173f75;color:#b4dcff}.pill.neutral{background:#344764;color:#e2eaf6}\n.due-card{background:#142c4b;border:1px solid #2a4165}.due-calendar{background:#203d62;color:#d4e9ff}.due-meta small{color:#adbfda}\n.dash-due-list{display:grid;gap:0}.dash-due{display:flex;align-items:flex-start;gap:11px;padding:11px 3px;border-bottom:1px solid #2b4263}.dash-due:last-child{border-bottom:0}.dash-due .dash-due-bar{height:42px;width:5px;border-radius:9px;flex-shrink:0;background:#f0b23c}.dash-due.over .dash-due-bar,.dash-due.bad .dash-due-bar{background:#ff566c}.dash-due .dash-due-info{min-width:0;flex:1}.dash-due .dash-due-info button{color:#eef7ff;font-size:12px;font-weight:720}.dash-due .dash-due-info small{display:block;color:#b6cae4;font-size:11px;line-height:1.55;margin-top:4px}.dash-due .dash-due-info strong{color:#ff9b9e}.dash-due .dash-due-chevron{font-size:20px;color:#8caed7}\n.mini-cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:3px;margin:9px 0 12px}.mini-cal .week{font-size:10px;color:#98afd2;text-align:center;padding:5px 0}.mini-cal .day{min-height:30px;text-align:center;border:0;background:transparent;color:#dcecff;border-radius:8px;position:relative;padding:5px 0;font-size:11px;cursor:pointer}\n.mini-cal .day:hover,.mini-cal .day.selected{background:#1e79fa;color:#fff}.mini-cal .day.today{outline:1px solid #5ab8ff;outline-offset:-2px}.mini-cal .day i{width:4px;height:4px;display:block;position:absolute;bottom:1px;left:calc(50% - 2px);border-radius:50%;background:#37dfa2}.mini-cal .day:disabled{cursor:default}.mini-cal .day:disabled:hover{background:transparent}.calendar-overview{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:15px}.mini-cal-tools{display:flex;justify-content:space-between;align-items:center;gap:8px}.mini-cal-tools strong{font-size:12px}.mini-cal-tools button{border:0;color:#a5d5ff;background:#26466c;border-radius:8px;padding:5px 9px;cursor:pointer}.mini-agenda{border-left:1px solid #314b72;padding-left:15px;display:flex;flex-direction:column;gap:10px}.mini-agenda-title{font-size:11px;font-weight:750;color:#b1d4fd}.mini-event{padding:9px 0;border-bottom:1px solid #2b466b;display:flex;gap:9px;align-items:flex-start}.mini-event:last-child{border-bottom:0}.mini-event .dot{width:7px;height:7px;flex-shrink:0;background:#25cf85;border-radius:50%;margin-top:6px}.mini-event strong{font-size:11px;color:#ecf7ff}.mini-event button{color:#d4e8fd;font-size:11px}.mini-event small{font-size:10px;display:block;color:#9ab8d8;margin-top:4px}\n.search{background:#132b4a;color:#f0f7ff;border:1px solid #365577}.search::placeholder{color:#acc2db}.search:focus,input:focus,textarea:focus,select:focus{border-color:#54a6ff;box-shadow:0 0 0 3px #2b93fa22}\n.chip{background:#193457;color:#c5d9f3;border-color:#35567a}.chip:hover{background:#264c7e}.chip.selected{background:#176ef0;color:#fff;border-color:#3488ff}\n.report-grid{margin-top:16px}.report-box{background:linear-gradient(130deg,#173253,#112542);border:1px solid #2c476f;color:#e8f4ff}.report-box h3{color:#f4f8ff}.minirow{border-color:#2c4669}.minirow span{color:#afc4df}.progress-track{background:#385579}.progress-fill{background:#30c88b}\n.agenda-row{background:#1a3759;border-color:#335478}.agenda-clock{background:#25486e;color:#b8e0ff}.agenda-main small{color:#b6cce4}.agenda-row.deadline{background:#49381e;border-color:#765938}.agenda-row.deadline .agenda-clock{background:#70501f;color:#ffdf9e}\n.empty{color:#b6c8e0}.empty p{color:#afc0d6}.subdued{color:#afc7e2}.note{background:#163e56;color:#c2e4e9}.note.warning{background:#50391f;color:#ffe4ba}\n.cal-toolbar strong{color:#eef6ff}.cal-week{color:#a8bed9}.cal-day{background:#142c4a;color:#d7e8fa;border-color:#345273}.cal-day.emptyday{background:#0e213e}.cal-day.is-today{background:#174a80;border-color:#4a9fff}.cal-event{background:#185044;color:#adf2d5}.cal-deadline{background:#665027;color:#ffecb9}.cal-deadline:hover{background:#856431}\n.modal{background:#f7faff;color:#1a3452;border:1px solid #d5e3f1}.modalhead{border-color:#d9e4ee}.modalhead h2{color:#18375a}.modalfoot{border-color:#d9e4ee}.modal .titlelink{color:#144d85}.modal .titlelink:hover{color:#176be6}.modal .note{background:#e3f5f8;color:#205862}.modal .note.warning{background:#fff5de;color:#805417}.modal .btn.secondary{background:#f4f8ff;color:#244267;border-color:#c5d8e8}.modal .btn.danger{background:#fff3f4;color:#b32439;border-color:#e7b8c0}\n.modal .field label{color:#3b5a77}.modal .field input,.modal .field textarea,.modal .field select{color:#173448;background:#fff}.modal .candidate{background:#fff;color:#1c3450}.modal .candidate p,.modal .help{color:#617b90}\n.overlay{background:#030e20b8}.modal{box-shadow:0 24px 70px #0007}.overlay.on .modal{animation:show-modal .16s ease-out both}@keyframes show-modal{from{opacity:.85;transform:translateY(7px)}to{opacity:1;transform:translateY(0)}}\n.spinner{background:#071a32c8;color:#e6f5ff}.toast{background:#12345b;box-shadow:0 12px 34px #0007}.toast.show{animation:fade-content .16s ease both}\n.filter-title{color:#eaf4ff}.field label{color:#c4daf4}.field input,.field textarea,.field select{background:#f6f9fe;color:#183754;border:1px solid #bbcfe4}\n.settings{max-width:820px}.settings .field label{color:#cde0f8}.settings h2{color:#edf6ff}\n.report-overview{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.report-tile{padding:18px}.report-tile .v{font-size:30px;font-weight:800;color:#fff}.report-tile small{display:block;color:#b3c8e2;margin-top:5px}.bar-track{background:#2d4668;height:9px;border-radius:9px;overflow:hidden;margin-top:10px}.bar-fill{height:100%;background:linear-gradient(90deg,#2699ee,#32d5ae);border-radius:9px}.report-detail{display:grid;grid-template-columns:1fr 1fr;gap:15px;margin-top:15px}.report-detail .panel{margin:0}\n@media(max-width:1230px){.dashboard-layout{grid-template-columns:minmax(0,1fr)}.dashboard-side{grid-template-columns:1fr 1fr}.today-head{display:none}.topsearch{width:min(290px,28vw)}}\n@media(max-width:1050px){.topbar{flex-wrap:wrap}.topsearch{width:min(320px,45vw)}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.dashboard-side{grid-template-columns:1fr 1fr}}\n@media(max-width:700px){.side{position:static;min-height:0;width:100%;border-right:0;padding:9px 11px 12px}.brand{padding:3px 2px 10px;align-items:center}.brand .mark{width:31px;height:31px}.brand .mark .ico{width:20px;height:20px}.brand strong{font-size:13px}.brand strong br{display:none}.brand small{font-size:10px;max-width:none;margin-top:2px}.navigation{display:flex;overflow-x:auto;padding-bottom:2px}.navbtn{min-width:max-content;font-size:11px;padding:9px 12px}.navbtn .ico{width:15px;height:15px}.sidefoot{display:none}.topbar{padding:13px;min-height:0;gap:10px}.topbar h1{font-size:17px}.header-eyebrow{display:none}.header-actions{width:100%;justify-content:space-between}.topsearch{width:auto;min-width:0;flex:1}.key-hint{display:none}.content{padding:15px 12px 35px}.stats{gap:10px;margin-bottom:13px}.stat.stat-link{min-height:137px}.stat .stat-watermark .ico{width:52px;height:52px}.stat .stat-top{gap:7px}.stat .stat-icon{width:34px;height:34px}.stat .stat-icon .ico{width:20px;height:20px}button.stat.stat-link{padding:13px 12px 12px}button.stat.stat-link .lbl{font-size:11px}button.stat.stat-link .num{font-size:27px}.dashboard-side{grid-template-columns:1fr;gap:13px}.dashboard-layout{gap:13px}.panel{padding:14px}.panelhead{flex-direction:row;align-items:center}.calendar-overview{grid-template-columns:1fr}.mini-agenda{border-left:0;border-top:1px solid #314b72;padding:12px 0 0}.mini-cal .day{min-height:38px}.tbl{min-width:570px}.report-overview{grid-template-columns:1fr 1fr}.report-detail{grid-template-columns:1fr}.topsearch input{font-size:12px}}\n@media(max-width:385px){button.stat.stat-link{min-height:135px}.stat .stat-icon{display:none}.topbar .btn{padding:9px 11px}.report-overview{grid-template-columns:1fr}}\n@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}\n";
    document.head.appendChild(theme);
    old.insertAdjacentHTML('beforebegin',"<svg class=\"svg-sprite\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><defs>\n<symbol id=\"i-home\" viewBox=\"0 0 24 24\"><path d=\"m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z\"/></symbol>\n<symbol id=\"i-doc\" viewBox=\"0 0 24 24\"><path d=\"M6 2h8l5 5v14H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z\"/><path d=\"M14 2v6h5M8 12h8M8 16h8\"/></symbol>\n<symbol id=\"i-files\" viewBox=\"0 0 24 24\"><rect x=\"7\" y=\"3\" width=\"13\" height=\"16\" rx=\"2\"/><path d=\"M4 7H3v14h13v-2M10 8h7M10 12h7\"/></symbol>\n<symbol id=\"i-clock\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/></symbol>\n<symbol id=\"i-bell\" viewBox=\"0 0 24 24\"><path d=\"M18 8a6 6 0 0 0-12 0c0 8-3 7-3 9h18c0-2-3-1-3-9M10 21h4\"/></symbol>\n<symbol id=\"i-check\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"m8 12 3 3 5-6\"/></symbol>\n<symbol id=\"i-calendar\" viewBox=\"0 0 24 24\"><rect x=\"3\" y=\"5\" width=\"18\" height=\"16\" rx=\"2\"/><path d=\"M7 2v6M17 2v6M3 10h18\"/></symbol>\n<symbol id=\"i-chart\" viewBox=\"0 0 24 24\"><path d=\"M5 20V10h4v10M10 20V4h4v16M15 20v-8h4v8M3 20h18\"/></symbol>\n<symbol id=\"i-settings\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"m19 13 2-1-2-1-.6-2 1-2-2-2-2 1-2-.6-1-2-1 2-2 .6-2-1-2 2 1 2-.6 2-2 1 2 1 .6 2-1 2 2 2 2-1 2 .6 1 2 1-2 2-.6 2 1 2-2-1-2z\"/></symbol>\n<symbol id=\"i-search\" viewBox=\"0 0 24 24\"><circle cx=\"10.5\" cy=\"10.5\" r=\"6.5\"/><path d=\"m16 16 5 5\"/></symbol>\n<symbol id=\"i-plus\" viewBox=\"0 0 24 24\"><path d=\"M12 4v16M4 12h16\"/></symbol>\n<symbol id=\"i-arrow\" viewBox=\"0 0 24 24\"><path d=\"M4 12h16m-6-6 6 6-6 6\"/></symbol>\n<symbol id=\"i-sand\" viewBox=\"0 0 24 24\"><path d=\"M6 2h12M6 22h12M7 2c0 7 10 7 10 10s-10 3-10 10M17 2c0 7-10 7-10 10s10 3 10 10\"/></symbol>\n</defs></svg>\n<div class=\"shell\">\n <aside class=\"side\">\n  <div class=\"brand\"><div class=\"mark\"><svg class=\"ico\" viewBox=\"0 0 24 24\"><use href=\"#i-doc\"></use></svg></div><div class=\"brand-words\"><strong>Theo dõi hạn<br>văn bản</strong><small></small></div></div>\n  <nav class=\"navigation\" id=\"nav\" aria-label=\"Điều hướng ứng dụng\">\n   <button type=\"button\" class=\"navbtn active\" data-view=\"home\"><svg class=\"ico\"><use href=\"#i-home\"></use></svg> Tổng quan</button>\n   <button type=\"button\" class=\"navbtn\" data-view=\"documents\"><svg class=\"ico\"><use href=\"#i-doc\"></use></svg> Văn bản</button>\n   <button type=\"button\" class=\"navbtn\" data-view=\"deadlines\"><svg class=\"ico\"><use href=\"#i-clock\"></use></svg> Mốc hạn</button>\n   <button type=\"button\" class=\"navbtn\" data-view=\"calendar\"><svg class=\"ico\"><use href=\"#i-calendar\"></use></svg> Lịch công tác</button>\n   <button type=\"button\" class=\"navbtn\" data-view=\"reports\"><svg class=\"ico\"><use href=\"#i-chart\"></use></svg> Báo cáo</button>\n   <button type=\"button\" class=\"navbtn\" data-view=\"settings\"><svg class=\"ico\"><use href=\"#i-settings\"></use></svg> Cài đặt</button>\n  </nav>\n  <div class=\"sidefoot\"><span class=\"sidebar-emblem\">▤</span><strong>Ứng dụng của đơn vị</strong><br>Dữ liệu lưu riêng trên Google Sheets<br>Không lưu tệp PDF/Word gốc.</div>\n </aside>\n <main class=\"main\">\n  <header class=\"topbar\">\n   <div class=\"headtitle\"><div class=\"header-eyebrow\"></div><h1>Theo dõi hạn văn bản</h1><div class=\"desc\"><span id=\"pageTitle\">Tổng quan</span><span class=\"mid-dot\"> · </span><span id=\"pageDesc\">Theo dõi hạn văn bản đến và đi</span></div></div>\n   <div class=\"header-actions\"><label class=\"topsearch\"><svg class=\"ico\"><use href=\"#i-search\"></use></svg><input type=\"search\" id=\"globalSearch\" placeholder=\"Tìm số, ký hiệu, trích yếu...\" aria-label=\"Tìm kiếm văn bản\"><span class=\"key-hint\">Ctrl + K</span></label><span class=\"today-head\" id=\"todayHead\">Hôm nay</span><button class=\"btn\" id=\"newDocBtn\"><svg class=\"ico\"><use href=\"#i-plus\"></use></svg><span class=\"desktoponly\">Tiếp nhận văn bản</span><span class=\"mobileonly\">Thêm</span></button></div>\n  </header>\n  <div class=\"content\" id=\"content\"><div class=\"card empty\">Đang kết nối bảng dữ liệu...</div></div>\n </main>\n</div>");
    old.remove();
    var brand=document.querySelector('.brand-words small');if(brand)brand.textContent=unit;
    var header=document.querySelector('.header-eyebrow');if(header)header.textContent=unit;
  }
  upgradeShellV304();

  var $ = function (selector) { return document.querySelector(selector); };
  var container = $('#content');
  var app = {
    docs: [], dues: [], events: [], calendarMonth: '', today: '', email: '', search: '', view: 'home',
    filter: 'all', webAppUrl: '', spreadsheetUrl: '', editing: null, selectedDues: []
  };
  var titles = {
    home: ['Tổng quan', 'Tình hình văn bản và mốc hạn cần xử lý'],
    documents: ['Văn bản', 'Văn bản đến và văn bản đi của đơn vị'],
    reports: ['Báo cáo', 'Thống kê nhanh từ dữ liệu của đơn vị'],
    DEN: ['Văn bản đến', 'Các hạn tham mưu và giải quyết văn bản đến'],
    DI: ['Văn bản đi', 'Các hạn soạn thảo, phát hành và phản hồi'],
    deadlines: ['Mốc hạn', 'Nhiều mốc hạn có thể thuộc cùng một văn bản'],
     calendar: ['Lịch công tác','Lịch họp, lịch làm việc và hạn văn bản'],
    settings: ['Cài đặt', 'Nhắc hạn qua email trên điện thoại']
  };
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];
    });
  }
  function short(v,n) { v=String(v||''); return v.length>n?v.slice(0,n)+'…':v; }
  function vnDate(v) {
    v=String(v||'').slice(0,10);
    return /^\d{4}-\d{2}-\d{2}$/.test(v)?v.slice(8,10)+'/'+v.slice(5,7)+'/'+v.slice(0,4):'—';
  }
  function daysLeft(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v||'') || !app.today) return 9999;
    return Math.round((Date.parse(v+'T00:00:00Z')-Date.parse(app.today+'T00:00:00Z'))/86400000);
  }
  function status(m) {
    if (m.TrangThai==='HOAN_THANH') return {label:'Hoàn thành',cls:'ok'};
    var n=daysLeft(m.NgayHan);
    if (n<0) return {label:'Quá hạn '+Math.abs(n)+' ngày',cls:'bad'};
    if (n===0) return {label:'Hạn hôm nay',cls:'bad'};
    if (n<=3) return {label:'Còn '+n+' ngày',cls:'warn'};
    if (n<=7) return {label:'Còn '+n+' ngày',cls:'soft'};
    return {label:'Còn '+n+' ngày',cls:'neutral'};
  }
  function note(text,isError) {
    var el=$('#toast');
    el.textContent=text;
    el.style.background=isError?'#aa3946':'#17615c';
    el.classList.add('show');
    clearTimeout(note.timer);
    note.timer=setTimeout(function(){el.classList.remove('show');},5000);
  }
  function busy(on) { $('#busy').classList.toggle('show',!!on); }
  function api(name) {
    var args=Array.prototype.slice.call(arguments,1);
    return new Promise(function(resolve,reject){
      if (!window.google || !google.script || !google.script.run) {
        reject(new Error('Hãy mở ứng dụng bằng đường dẫn Apps Script đã triển khai.'));
        return;
      }
      var run=google.script.run.withSuccessHandler(resolve).withFailureHandler(function(e){
        reject(new Error(e && e.message ? e.message : String(e)));
      });
      try { run[name].apply(run,args); } catch (error) { reject(error); }
    });
  }
  function docOf(id) { return app.docs.find(function(d){return d.ID===id;}) || {}; }
  function kpis() {
    var active=app.dues.filter(function(d){return d.TrangThai!=='HOAN_THANH';});
    return {
      soon:active.filter(function(d){var n=daysLeft(d.NgayHan);return n>=1&&n<=7;}).length,
      now:active.filter(function(d){return daysLeft(d.NgayHan)===0;}).length,
      over:active.filter(function(d){return daysLeft(d.NgayHan)<0;}).length,
      done:app.dues.length-active.length
    };
  }
  function uiIcon(name) {return '<svg class="ico" aria-hidden="true"><use href="#i-'+name+'"></use></svg>';}
  function card(name,number,style,desc,act,icon) {
    return '<button type="button" class="card stat stat-link '+style+'" data-act="'+(act==='documents'?'showView':'kpiFilter')+'" data-value="'+esc(act)+'" aria-label="'+esc(name)+': '+esc(number)+'. '+esc(desc)+'">'+
      '<span class="stat-top"><span class="stat-icon">'+uiIcon(icon)+'</span><span class="lbl">'+esc(name)+'</span></span>'+
      '<span class="num">'+esc(number)+'</span><span class="hint">'+esc(desc)+'</span><span class="stat-watermark">'+uiIcon(icon)+'</span></button>';
  }
  function pill(m) {var s=status(m);return '<span class="pill '+s.cls+'">'+esc(s.label)+'</span>';}
  function duesByDoc() {
    var map=Object.create(null);
    app.dues.forEach(function(d){(map[d.VanBanID]||(map[d.VanBanID]=[])).push(d);});
    return map;
  }
  function docPill(doc,byDoc) {
    var a=(byDoc||duesByDoc())[doc.ID]||[];
    if (!a.length) return '<span class="pill neutral">Chưa có hạn</span>';
    if (a.every(function(x){return x.TrangThai==='HOAN_THANH';})) return '<span class="pill ok">Đã hoàn thành</span>';
    var active=a.filter(function(x){return x.TrangThai!=='HOAN_THANH';});
    active.sort(function(a,b){return (a.NgayHan||'').localeCompare(b.NgayHan||'');});
    return pill(active[0]);
  }
  function setView(view) { app.view=view;app.search='';app.filter='all';if(view==='home'){app.homeFilter='all';app.homePage=0;}render(); }
  function render() {
    var t=titles[app.view]||titles.home;
    $('#pageTitle').textContent=t[0];$('#pageDesc').textContent=t[1];
    $('#todayHead').textContent='Hôm nay '+vnDate(app.today);
    $('#newDocBtn').classList.toggle('hidden',app.view==='settings'||app.view==='reports');
    var activeNav=app.view==='DEN'||app.view==='DI'?'documents':app.view;
    document.querySelectorAll('.navbtn').forEach(function(el){el.classList.toggle('active',el.dataset.view===activeNav);});
    var global=$('#globalSearch');if(global&&document.activeElement!==global)global.value=app.search;
    if(app.view==='home')home();
    else if(app.view==='documents'||app.view==='DEN'||app.view==='DI')documents();
    else if(app.view==='deadlines')deadlines();
    else if(app.view==='calendar')calendarV32();
    else if(app.view==='reports')reports();
    else settings();
  }
  function miniCalendar() {
    var month=app.dashboardMonth||app.today.slice(0,7);
    var year=Number(month.slice(0,4)),m=Number(month.slice(5,7));
    var first=(new Date(Date.UTC(year,m-1,1)).getUTCDay()+6)%7;
    var count=new Date(Date.UTC(year,m,0)).getUTCDate();
    var day=app.dashboardDay||app.today;
    var entries=Object.create(null);
    app.events.forEach(function(e){if(e.TrangThai!=='HUY'&&e.Ngay&&(e.Ngay.slice(0,7)===month))entries[e.Ngay]=true;});
    var html='<div class="calendar-overview"><div><div class="mini-cal-tools"><button type="button" data-act="homePrev" aria-label="Tháng trước">‹</button><strong>Tháng '+m+'/'+year+'</strong><button type="button" data-act="homeNext" aria-label="Tháng sau">›</button></div><div class="mini-cal">';
    ['T2','T3','T4','T5','T6','T7','CN'].forEach(function(x){html+='<span class="week">'+x+'</span>';});
    for(var i=0;i<first;i++)html+='<span class="day"></span>';
    for(var n=1;n<=count;n++){
      var iso=month+'-'+String(n).padStart(2,'0');
      html+='<button type="button" class="day '+(iso===app.today?'today ':'')+(iso===day?'selected':'')+'" data-act="homeDay" data-value="'+iso+'" aria-label="Xem lịch '+n+'/'+m+'/'+year+'">'+n+(entries[iso]?'<i></i>':'')+'</button>';
    }
    html+='</div></div><div class="mini-agenda"><div class="mini-agenda-title">Công tác ngày '+vnDate(day)+'</div>';
    var onDay=app.events.filter(function(e){return e.Ngay===day&&e.TrangThai!=='HUY';}).sort(function(a,b){return (a.GioBatDau||'').localeCompare(b.GioBatDau||'');});
    if(onDay.length){onDay.slice(0,4).forEach(function(e){html+='<div class="mini-event"><span class="dot"></span><div><strong>'+esc(e.GioBatDau||'')+' – '+esc(e.GioKetThuc||'')+'</strong><div><button class="titlelink" data-act="calEdit" data-id="'+esc(e.ID)+'">'+esc(short(e.NoiDung,88))+'</button></div><small>'+esc(short(e.DiaDiem||'Lịch công tác',65))+'</small></div></div>';});}
    else html+='<div class="empty" style="padding:18px 0">Chưa có lịch công tác ngày này.</div>';
    html+='</div></div>';return html;
  }
  function home() {
    var byDoc=duesByDoc(),f=app.homeFilter||'all',pg=app.homePage||0,limit=app.homeLimit||10;
    function matches(m,k){if(k==='done')return m.TrangThai==='HOAN_THANH';if(m.TrangThai==='HOAN_THANH'||!isValidDate(m.NgayHan))return false;var n=daysLeft(m.NgayHan);return k==='open'||(k==='over'&&n<0)||(k==='today'&&n===0)||(k==='soon'&&n>=1&&n<=7)||(k==='later'&&n>7);}
    function relevant(d,k){return (byDoc[d.ID]||[]).filter(m=>matches(m,k)).sort((a,b)=>(a.NgayHan||'').localeCompare(b.NgayHan||''));}
    function classify(d){var a=byDoc[d.ID]||[],m=relevant(d,'open')[0];if(m){var n=daysLeft(m.NgayHan);return n<0?'over':n===0?'today':n<=7?'soon':'later';}return a.length&&a.every(m=>m.TrangThai==='HOAN_THANH')?'done':'review';}
    var groups=new Map(app.docs.map(d=>[d.ID,classify(d)]));
    function group(d){return groups.get(d.ID);}
    function matchDoc(d,k){return k==='all'||group(d)===k;}
    var options=[['all','Tổng văn bản','total','Toàn bộ văn bản','files'],['over','Quá hạn','urgent','Chưa hoàn thành','bell'],['today','Hạn hôm nay','processing','Đến hạn trong ngày','clock'],['soon','Sắp đến hạn','processing','Còn 1–7 ngày','sand'],['later','Trong hạn','total','Còn trên 7 ngày','calendar'],['done','Hoàn thành','done','Hoàn thành mọi mốc','check']];
    var body='<div class="stats v311-stats">'+options.map(function(o){return card(o[1],app.docs.filter(d=>matchDoc(d,o[0])).length,o[2],o[3],o[0],o[4]).replace('data-act="kpiFilter"','data-act="homeFilter"').replace('aria-label=', 'aria-pressed="'+(f===o[0])+'" aria-label=');}).join('')+'</div>';
    var reviewCount=app.docs.filter(d=>group(d)==='review').length;
    var incomplete=app.docs.filter(d=>group(d)!=='review'&&(byDoc[d.ID]||[]).some(m=>m.TrangThai!=='HOAN_THANH'&&!isValidDate(m.NgayHan))).length;
    body+='<div class="v311-review note" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px;background:var(--glass-strong);color:var(--fg);border:1px solid var(--edge);padding:8px 12px"><span>Chưa xác định hạn / chưa có mốc: <strong>'+reviewCount+'</strong> văn bản · Cần đối chiếu, không tính đã hoàn thành.'+(incomplete?' Ngoài ra có '+incomplete+' văn bản đang theo dõi còn mốc thiếu ngày.':'')+'</span><button type="button" class="btn secondary tiny" data-act="homeFilter" data-value="review" aria-pressed="'+(f==='review')+'">Xem cần rà soát →</button></div>';
    var list=app.docs.filter(d=>matchDoc(d,f));list.sort((a,b)=>{if(['over','today','soon','later'].includes(f)){return (relevant(a,f)[0]?.NgayHan||'').localeCompare(relevant(b,f)[0]?.NgayHan||'')||(b.NgayTao||'').localeCompare(a.NgayTao||'');}return (b.NgayTao||'').localeCompare(a.NgayTao||'');});
    pg=Math.max(0,Math.min(pg,Math.max(0,Math.ceil(list.length/limit)-1)));app.homePage=pg;
    var label=f==='all'?'Văn bản gần đây':f==='review'?'Văn bản cần rà soát':options.find(o=>o[0]===f)[1];
    body+='<div class="dashboard-layout v311-layout"><section class="card panel dashboard-main v311-docs"><div class="panelhead"><h2>'+uiIcon('doc')+' &nbsp;'+esc(label)+' <span class="subdued v311-count">('+list.length+' văn bản)</span></h2><div class="v311-tools">'+(f!=='all'?'<button class="panel-link" data-act="homeFilter" data-value="all">Bỏ lọc ×</button>':'')+'<button class="panel-link" data-act="showView" data-value="documents">Xem tất cả →</button></div></div>';
    if(list.length){body+='<div class="tablewrap"><table class="tbl v311-table"><colgroup><col style="width:17%"><col style="width:54%"><col style="width:14%"><col style="width:15%"></colgroup><thead><tr><th>Số ký hiệu / Cơ quan</th><th>Trích yếu</th><th>Hạn xử lý</th><th>Trạng thái</th></tr></thead><tbody>';
      list.slice(pg*limit,(pg+1)*limit).forEach(d=>{var g=group(d),ds=relevant(d,g==='done'?'done':'open'), m=ds[0], all=byDoc[d.ID]||[], invalid=all.some(x=>x.TrangThai!=='HOAN_THANH'&&!isValidDate(x.NgayHan));body+='<tr><td><strong>'+esc(d.SoKyHieu||'Chưa có số')+'</strong><div class="idline v311-clamp" title="'+esc(d.CoQuan||'')+'">'+esc(d.CoQuan||'—')+'</div></td><td><button class="titlelink v311-subject" title="'+esc(d.TrichYeu)+'" data-act="doc" data-id="'+esc(d.ID)+'">'+esc(d.TrichYeu||'—')+'</button></td><td>'+(g==='done'?'—':m?vnDate(m.NgayHan):'—')+(ds.length>1?'<div class="idline">+'+(ds.length-1)+' mốc khác</div>':'')+'</td><td>'+(g==='review'?'<span class="pill neutral">Cần rà soát</span>':m?pill(m):docPill(d,byDoc))+(invalid&&g!=='review'?'<div class="idline">Có mốc thiếu ngày</div>':'')+'</td></tr>';});body+='</tbody></table></div>';
    }else body+='<div class="empty">Không có văn bản phù hợp.</div>';
    body+='<div class="v311-page"><span class="subdued">'+(list.length?pg*limit+1:0)+'–'+Math.min((pg+1)*limit,list.length)+' / '+list.length+' văn bản</span><div class="v311-tools"><label class="subdued">Số dòng <select id="homeLimit"><option value="6" '+(limit===6?'selected':'')+'>6</option><option value="10" '+(limit===10?'selected':'')+'>10</option><option value="20" '+(limit===20?'selected':'')+'>20</option></select></label><button class="btn secondary tiny" data-act="homePage" data-value="-1" '+(pg===0?'disabled':'')+'>‹</button><button class="btn secondary tiny" data-act="homePage" data-value="1" '+((pg+1)*limit>=list.length?'disabled':'')+'>›</button></div></div></section>';
    body+='<div class="dashboard-side v311-bottom"><section class="card panel v311-calendar"><div class="panelhead"><h2>'+uiIcon('calendar')+' &nbsp;Lịch công tác</h2><button class="panel-link" data-act="calAdd">+ Thêm lịch</button></div>'+miniCalendar()+'</section><section class="card panel v311-today"><div class="panelhead"><h2>'+uiIcon('bell')+' &nbsp;Việc cần làm hôm nay</h2><button class="panel-link" data-act="kpiFilter" data-value="today">Mốc hôm nay →</button></div><div class="subdued" style="font-size:12px;margin-bottom:8px">Gồm mốc quá hạn chưa xong và mốc đến hạn hôm nay · '+vnDate(app.today)+'</div><div class="dash-due-list">';
    var today=app.dues.filter(m=>groups.has(m.VanBanID)&&(matches(m,'over')||matches(m,'today'))).sort((a,b)=>a.NgayHan.localeCompare(b.NgayHan));
    if(today.length)today.forEach(m=>{var d=docOf(m.VanBanID),n=daysLeft(m.NgayHan);body+='<div class="dash-due '+(n<0?'over':'warn')+'"><span class="dash-due-bar"></span><div class="dash-due-info"><button class="titlelink" data-act="due" data-id="'+esc(m.ID)+'">'+esc((d.SoKyHieu||'Văn bản')+' – '+m.TenMoc)+'</button><small>Hạn: '+vnDate(m.NgayHan)+' · <strong>'+esc(n<0?'Quá hạn '+(-n)+' ngày':'Đến hạn hôm nay')+'</strong> · <button class="panel-link" data-act="doc" data-id="'+esc(d.ID)+'">Xem văn bản</button></small></div><button class="btn secondary tiny" data-act="toggle" data-id="'+esc(m.ID)+'">Hoàn thành</button></div>';});else body+='<div class="empty">Không có mốc quá hạn hoặc đến hạn hôm nay.</div>';
    body+='</div></section></div></div>';container.innerHTML=body;$('#homeLimit').onchange=function(){app.homeLimit=Number(this.value);app.homePage=0;home();};
  }
  function documents() {
    var byDoc=duesByDoc();
    var q=app.search.toLowerCase();
    var filtered=app.docs.filter(function(d){return (app.view==='documents'||d.Loai===app.view) && ((d.SoKyHieu||'')+' '+(d.TrichYeu||'')+' '+(d.CoQuan||'')).toLowerCase().includes(q);});
    filtered.sort(function(a,b){return (b.NgayTao||'').localeCompare(a.NgayTao||'');});
    var html='<div class="toolbar"><input id="search" class="search" placeholder="Tìm số, ký hiệu, cơ quan, trích yếu" value="'+esc(app.search)+'"><div class="filters">';
    [['documents','Tất cả'],['DEN','Văn bản đến'],['DI','Văn bản đi']].forEach(function(opt){html+='<button class="chip '+(app.view===opt[0]?'selected':'')+'" data-act="showView" data-value="'+opt[0]+'">'+opt[1]+'</button>';});
    html+='</div><span class="subdued">'+filtered.length+' văn bản</span></div><section class="card panel"><div class="panelhead"><h2>'+((titles[app.view]||titles.documents)[0])+'</h2></div>';
    if(filtered.length){
      html+='<div class="tablewrap"><table class="tbl"><thead><tr><th>Văn bản</th><th>Loại</th><th>Cơ quan</th><th>Ngày ban hành</th><th>Mốc hạn còn mở</th></tr></thead><tbody>';
      filtered.forEach(function(d){var due=byDoc[d.ID]||[];
        html+='<tr><td><button class="titlelink" data-act="doc" data-id="'+esc(d.ID)+'">'+esc(short(d.TrichYeu,105))+'</button><div class="idline">'+esc(d.SoKyHieu||'—')+'</div></td><td><span class="pill '+(d.Loai==='DI'?'ok':'soft')+'">'+(d.Loai==='DI'?'Đi':'Đến')+'</span></td><td>'+esc(short(d.CoQuan,55))+'</td><td>'+vnDate(d.NgayBanHanh)+'</td><td>'+due.filter(function(x){return x.TrangThai!=='HOAN_THANH';}).length+' / '+due.length+'</td></tr>';
      });html+='</tbody></table></div>';
    }else html+='<div class="empty">Chưa có văn bản phù hợp.</div>';
    container.innerHTML=html+'</section>';bindSearch(documents);
  }
  function reports() {
    var count=app.docs.length, incoming=app.docs.filter(function(d){return d.Loai==='DEN';}).length;
    var done=app.dues.filter(function(d){return d.TrangThai==='HOAN_THANH';}).length;
    var active=app.dues.length-done, late=app.dues.filter(function(d){return d.TrangThai!=='HOAN_THANH'&&daysLeft(d.NgayHan)<0;}).length;
    var pct=app.dues.length?Math.round(100*done/app.dues.length):0;
    function reportTile(n,title,desc){return '<section class="card report-tile"><strong class="v">'+n+'</strong><small>'+esc(title)+'</small><small>'+esc(desc)+'</small></section>';}
    var html='<div class="report-overview">'+reportTile(count,'Tổng văn bản','Số liệu từ VAN_BAN')+reportTile(app.dues.length,'Tổng mốc hạn','Số liệu từ MOC_HAN')+reportTile(pct+'%','Tỷ lệ mốc hạn hoàn thành','Tính trên toàn bộ mốc hạn')+'</div>';
    html+='<div class="report-detail"><section class="card panel"><h2>Phân loại văn bản</h2><div class="minirow"><span>Văn bản đến</span><strong>'+incoming+'</strong></div><div class="minirow"><span>Văn bản đi</span><strong>'+(count-incoming)+'</strong></div><div class="bar-track"><div class="bar-fill" style="width:'+(count?Math.round(100*incoming/count):0)+'%"></div></div></section>';
    html+='<section class="card panel"><h2>Tiến độ giải quyết mốc hạn</h2><div class="minirow"><span>Đã hoàn thành</span><strong>'+done+'</strong></div><div class="minirow"><span>Chưa hoàn thành</span><strong>'+active+'</strong></div><div class="minirow"><span>Trong đó quá hạn</span><strong>'+late+'</strong></div><div class="bar-track"><div class="bar-fill" style="width:'+pct+'%"></div></div></section></div>';
    html+='<div class="note" style="margin-top:16px">Thống kê được tính từ dữ liệu hiện có trong Google Sheets của người dùng. Đây là bảng tổng hợp trực tiếp trên Web App, không sửa bảng nguồn.</div>';
    container.innerHTML=html;
  }
  function deadlines() {
    var list=app.dues.filter(function(m){
      if(app.filter==='open'&&m.TrangThai==='HOAN_THANH')return false;
      if(app.filter==='today'&&(m.TrangThai==='HOAN_THANH'||daysLeft(m.NgayHan)!==0))return false;
      if(app.filter==='over'&&(m.TrangThai==='HOAN_THANH'||daysLeft(m.NgayHan)>=0))return false;
      if(app.filter==='soon'&&(m.TrangThai==='HOAN_THANH'||daysLeft(m.NgayHan)<0||daysLeft(m.NgayHan)>7))return false;
      if(app.filter==='done'&&m.TrangThai!=='HOAN_THANH')return false;
      var d=docOf(m.VanBanID);
      return (m.TenMoc+' '+m.CanCu+' '+d.TrichYeu+' '+d.SoKyHieu).toLowerCase().includes(app.search.toLowerCase());
    }).sort(function(a,b){return a.NgayHan.localeCompare(b.NgayHan);});
    var html='<div class="toolbar"><input id="search" class="search" placeholder="Tìm mốc hạn..." value="'+esc(app.search)+'"><div class="filters">';
    [['all','Tất cả'],['open','Chưa xong'],['soon','Trong 7 ngày'],['today','Hôm nay'],['over','Quá hạn'],['done','Hoàn thành']].forEach(function(opt){
      html+='<button class="chip '+(app.filter===opt[0]?'selected':'')+'" data-act="filter" data-value="'+opt[0]+'">'+opt[1]+'</button>';
    });html+='</div></div><section class="card panel"><div class="panelhead"><h2>'+list.length+' mốc hạn</h2></div>';
    if(list.length){
      html+='<div class="tablewrap"><table class="tbl"><thead><tr><th>Mốc hạn / Văn bản</th><th>Ngày hạn</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>';
      list.forEach(function(m){
        var doc=docOf(m.VanBanID);
        html+='<tr><td><button class="titlelink" data-act="due" data-id="'+esc(m.ID)+'">'+esc(short(m.TenMoc,100))+'</button><div class="idline">'+esc(short(doc.SoKyHieu||doc.TrichYeu||'Văn bản',75))+'</div>'+(doc.ID?'<button type="button" class="btn secondary tiny" style="margin-top:7px" data-act="doc" data-id="'+esc(doc.ID)+'">Xem văn bản</button>':'')+'</td><td>'+vnDate(m.NgayHan)+'</td><td>'+pill(m)+'</td><td><button class="btn secondary tiny" data-act="toggle" data-id="'+esc(m.ID)+'">'+(m.TrangThai==='HOAN_THANH'?'Mở lại':'Hoàn thành')+'</button></td></tr>';
      });html+='</tbody></table></div>';
    }else{html+='<div class="empty">Không có mốc hạn phù hợp.</div>';}
    container.innerHTML=html+'</section>';bindSearch(deadlines);
  }
  function bindSearch(renderer) {
    var search=$('#search');if(!search)return;
    search.addEventListener('input',function(){app.search=search.value;});
    search.addEventListener('change',renderer);
    search.addEventListener('keydown',function(e){if(e.key==='Enter')renderer();});
  }
  
function settings() {
  container.innerHTML =
    '<section class="card panel settings">' +
    '<h2>Nhận nhắc hạn qua email</h2>' +
    '<p>Email sẽ nhận thông báo các mốc sắp đến hạn, đến hạn và quá hạn.</p>' +
    '<div class="formgrid">' +
      '<div class="field span">' +
        '<label>Email nhận thông báo</label>' +
        '<input id="reminderEmail" type="email" value="' +
          esc(app.email) + '" placeholder="Địa chỉ Gmail">' +
      '</div>' +
    '</div>' +
    '<div style="display:flex;flex-wrap:wrap;gap:10px;margin:15px 0">' +
      '<button class="btn" data-act="saveEmail">Lưu email</button>' +
      '<button class="btn secondary" data-act="testEmail">Gửi email kiểm tra</button>' +
      '<button class="btn" data-act="enableReminder">Bật nhắc hạn hằng ngày</button>' +
    '</div>' +
    '<div class="note warning">Email tự động chỉ được gửi khi có mốc cần cảnh báo. Hãy bật thông báo Gmail trên điện thoại để nhận biết thư mới.</div>' +
    '</section>';
}

  function modal(title,body,footer) {
    $('#modal').classList.remove('v311-intake');$('#modalTitle').textContent=title;$('#modalBody').innerHTML=body;$('#modalFoot').innerHTML=footer||'';
    $('#modal').classList.add('on');
  }
  function closeModal(){ if(!app.fileReading&&!app.savingDoc)$('#modal').classList.remove('on'); }
  function input(label,id,type,value,span) {
    return '<div class="field'+(span?' span':'')+'"><label>'+label+'</label><input id="'+id+'" type="'+(type||'text')+'" value="'+esc(value||'')+'"></div>';
  }
  // Hiển thị ngày theo chuẩn Việt Nam, giữ ISO yyyy-MM-dd khi gửi máy chủ.
  function toDisplayDateVN(value) {
    var x=String(value||'').trim();
    if(/^\d{4}-\d{2}-\d{2}$/.test(x))return x.slice(8,10)+'/'+x.slice(5,7)+'/'+x.slice(0,4);
    return x;
  }
  function toIsoDateVN(value) {
    var x=String(value||'').trim(),m;
    if(!x)return '';
    if((m=x.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))){
      var iso=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');
      return isValidDate(iso)?iso:null;
    }
    return /^\d{4}-\d{2}-\d{2}$/.test(x)&&isValidDate(x)?x:null;
  }
  function setIssueDate(iso) {
    if(iso)$('#dNgay').value=toDisplayDateVN(iso);
  }
  function docForm(doc,type) {
    app.ocrFilled={};app.ocrEdited=new Set(doc?.ID?Object.values(metadataFields):[]);app.ocrFile=null;
    doc=doc||{};app.editing=doc.ID||null;app.selectedDues=[];app.currentPdfFile=null;app.ocrFullText=null;app.pdfPages=null;app.pdfHeader=null;
    var body='<div class="formgrid"><div class="field"><label>Loại văn bản</label><select id="dLoai"><option value="DEN">Văn bản đến</option><option value="DI">Văn bản đi</option></select></div>'+
      input('Số, ký hiệu','dSo','text',doc.SoKyHieu)+'<div class="field"><label>Ngày ban hành (ngày/tháng/năm)</label><input id="dNgay" type="text" inputmode="numeric" placeholder="dd/mm/yyyy" maxlength="10" value="'+esc(toDisplayDateVN(doc.NgayBanHanh))+'"></div>'+input('Cơ quan ban hành','dCoQuan','text',doc.CoQuan)+
      '<div class="field span"><label>Trích yếu *</label><textarea id="dTrich" rows="2">'+esc(doc.TrichYeu||'')+'</textarea></div>'+
      '<div class="field span"><label>Liên kết đến hồ sơ công việc (nếu có)</label><input id="dLink" value="'+esc(doc.LienKetHoSo||'')+'"></div>'+
      '<div class="field span"><label>Nội dung chữ cần đối chiếu</label><textarea id="dText" rows="6" placeholder="Có thể dán nội dung chữ hoặc chọn PDF, DOCX, TXT, PNG hoặc JPEG">'+esc(doc.NoiDungChu||'')+'</textarea></div></div>'+
      '<div class="drop" id="drop" role="button" tabindex="0"><strong>Chọn hoặc kéo thả PDF, DOCX, TXT, PNG, JPEG</strong><span class="small">Đọc tạm trên máy, không lưu tệp gốc</span></div><input id="docFile" type="file" accept=".pdf,.docx,.txt,.png,.jpg,.jpeg" hidden>'+
      '<div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:8px"><button class="btn secondary tiny" id="parseText">Gợi ý mốc hạn</button><button class="btn secondary tiny" id="parseOutgoing">Nhận diện văn bản</button><button class="btn secondary tiny" id="ocrFirst" style="display:none">Đọc ảnh tiêu đề (OCR)</button><button class="btn tiny" id="ocrSmart" style="display:none">Smart OCR toàn văn</button></div>'+
      '<div class="help" style="margin-top:6px">SmartOCR V3.1.2 • phân tích tiêu đề theo tọa độ • OCR trang scan • xác nhận căn cứ</div><div class="help" id="ocrBuildStatus" role="status">Chưa đọc tệp mới</div><div id="suggestions"></div><div class="note" style="margin-top:10px">Mốc hạn do lãnh đạo giao nhưng không có trong văn bản: dùng “Thêm mốc” và ghi rõ căn cứ tại ô câu văn bản (ví dụ: “Lãnh đạo giao ngày…”, không ghi là hạn trong văn bản).</div><div class="sectionline">Mốc hạn cần theo dõi <button class="btn secondary tiny" id="addDue">＋ Thêm mốc</button></div><div id="inlineDues"></div>';
    modal(doc.ID?'Sửa thông tin văn bản':'Tiếp nhận văn bản',body,'<button class="btn secondary" id="cancel">Đóng</button><button class="btn" id="saveDoc">Lưu văn bản</button>');
    // V3.1.1 intake: place text and import on left, metadata and deadlines on right.
    var mb=$('#modalBody'), originalGrid=mb.querySelector('.formgrid'), textField=$('#dText').closest('.field'), left=document.createElement('div'), right=document.createElement('div'), split=document.createElement('div');
    left.className='v311-import';right.className='v311-meta';split.className='v311-form-split';
    var drop=$('#drop'), file=$('#docFile'), actions=drop.nextElementSibling.nextElementSibling, statusHelp=actions.nextElementSibling, ocrStatus=$('#ocrBuildStatus'), suggestions=$('#suggestions');
    left.innerHTML='<h3>Nội dung văn bản</h3>';right.innerHTML='<h3>Thông tin văn bản và mốc hạn</h3>';
    left.append(drop,file,actions,statusHelp,ocrStatus,textField);right.append(originalGrid,suggestions);while(mb.firstChild)right.append(mb.firstChild);split.append(left,right);mb.append(split);$('#modal').classList.add('v311-intake');
    $('#dText').rows=17;
    $('#dLoai').value=doc.Loai||type||'DEN';
    $('#cancel').onclick=closeModal;$('#saveDoc').onclick=saveDoc;
    $('#parseText').onclick=parseSuggestions;$('#parseOutgoing').onclick=applyUnifiedMetadata;$('#addDue').onclick=addDueEditor;
    $('#ocrFirst').onclick=()=>runImport(app.currentPdfFile,'header');$('#ocrSmart').onclick=()=>runImport(app.currentPdfFile,'all');
    for(const id of Object.values(metadataFields))$('#'+id).addEventListener('input',()=>app.ocrEdited.add(id));
    $('#drop').onclick=function(){$('#docFile').click();};
    $('#drop').onkeydown=function(event){
      if(event.key==='Enter'||event.key===' '){event.preventDefault();$('#docFile').click();}
    };
    $('#docFile').onchange=function(e){const file=e.target.files[0];e.target.value='';if(file)readFile(file);};
    $('#drop').ondragover=function(e){e.preventDefault();};
    $('#drop').ondrop=function(e){e.preventDefault();if(e.dataTransfer.files[0])readFile(e.dataTransfer.files[0]);};
    renderDueEditors();
  }
  function readDueEditors() {
  var rows = [];
  document.querySelectorAll('.draft-due').forEach(function(el) {
    var index = Number(el.dataset.idx);
    var ngayNhap = $('#dateDue' + index).value.trim();

    rows.push({
      TenMoc: $('#nameDue' + index).value,
      NgayHan: toIsoDateVN(ngayNhap),
      CanCu: $('#evidenceDue' + index).value
    });
  });
  app.selectedDues = rows;
}
  function renderDueEditors() {
    var body='';app.selectedDues.forEach(function(m,i){
      body+='<div class="candidate draft-due" data-idx="'+i+'"><div class="formgrid">'+
        input('Tên mốc hạn *','nameDue'+i,'text',m.TenMoc)+input('Ngày hạn *','dateDue'+i,'text',m.NgayHan ? vnDate(m.NgayHan) : '')+
        '<div class="field span"><label>Câu văn bản làm căn cứ</label><textarea id="evidenceDue'+i+'" rows="2">'+esc(m.CanCu||'')+'</textarea></div></div><button type="button" class="btn secondary tiny" data-act="removeDraft" data-idx="'+i+'">Bỏ mốc</button></div>';
    });
    $('#inlineDues').innerHTML=body||'<div class="help">Chưa có hạn. Có thể thêm sau khi lưu văn bản.</div>';
  }
  function addDueEditor() {
    readDueEditors();if(app.selectedDues.length>=20){note('Tối đa 20 mốc mỗi lần.',true);return;}app.selectedDues.push({TenMoc:'',NgayHan:'',CanCu:''});renderDueEditors();
  }
  function isValidDate(value) {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return false;
    var p=value.split('-').map(Number);var d=new Date(Date.UTC(p[0],p[1]-1,p[2]));
    return d.getUTCFullYear()===p[0]&&d.getUTCMonth()+1===p[1]&&d.getUTCDate()===p[2];
  }
  function cleanPdfText(text) {
    return V4OcrRules.normalizeText(text).split(/\r?\n/u).map(line=>line.trim()).join('\n').trim();
  }
  function normalizeHeaderLine(line){
    // Chỉ ghép các chữ cái bị PDF tách trong từ khóa hành chính; tránh ghép toàn bộ văn bản.
    return String(line||'').normalize('NFC')
      .replace(/\b([A-ZÀ-ỴĐ])(?:\s+([A-ZÀ-ỴĐ])){2,}\b/g,function(m){
        var parts=m.split(/\s+/);return parts.every(function(t){return t.length===1;})?parts.join(''):m;
      })
      .replace(/[ \t]{2,}/g,' ').trim();
  }
  function wordsCompact(s){return String(s||'').normalize('NFC').replace(/[^\p{L}\p{N}]/gu,'').toUpperCase();}
  function findAgency(lines){
    var patterns=[
      /(?:ỦY\s*BAN\s*NHÂN\s*DÂN|UỶ\s*BAN\s*NHÂN\s*DÂN)\s*(?:(?:TỈNH|THÀNH\s*PHỐ|HUYỆN|XÃ|PHƯỜNG)\s+[^\n]{2,65})?/i,
      /(?:SỞ\s+(?:GIÁO\s*DỤC|VĂN\s*HÓA|NỘI\s*VỤ|Y\s*TẾ|KHOA\s*HỌC|TÀI\s*CHÍNH|NÔNG\s*NGHIỆP)[^\n]{0,75})/i,
      /(?:BỘ\s+(?:GIÁO\s*DỤC|NỘI\s*VỤ|VĂN\s*HÓA|Y\s*TẾ|KHOA\s*HỌC)[^\n]{0,75})/i
    ];
    for(var i=0;i<Math.min(lines.length,18);i++){
      var line=normalizeHeaderLine(lines[i]);
      if(/CỘNG\s*HÒA|ĐỘC\s*LẬP|SỐ\s*[:：]|KÍNH\s*GỬI/i.test(line))continue;
      for(var j=0;j<patterns.length;j++){
        var m=line.match(patterns[j]);if(!m)continue;
        var v=m[0].split(/\s{3,}|\s+(?=CỘNG|Độc\s+lập|Số\s*:|Thái\s+Nguyên\s*,\s*ngày)/i)[0].trim();
        if(v.length>8&&v.length<100)return v;
      }
    }
    return '';
  }
  function extractDocNumber(lines){
    for(var i=0;i<Math.min(lines.length,28);i++){
      var l=normalizeHeaderLine(lines[i]);
      var m=l.match(/(?:^|\s)S\s*ố\s*[:：]\s*(?:\n\s*)?(\d{1,6}\s*\/\s*[A-ZÀ-ỴĐa-zđ0-9]+(?:\s*[-–]\s*[A-ZÀ-ỴĐa-zđ0-9]+){0,6})/i);
      if(!m && /\bS\s*ố\s*[:：]\s*$/.test(l) && i+1<lines.length){
        m=normalizeHeaderLine(lines[i+1]).match(/^(\d{1,6}\s*\/\s*[A-ZÀ-ỴĐa-zđ0-9]+(?:\s*[-–]\s*[A-ZÀ-ỴĐa-zđ0-9]+){0,6})/i);
      }
      if(m){
        var v=m[1].replace(/\s*\/\s*/g,'/').replace(/\s*[-–]\s*/g,'-').replace(/\s+/g,'');
        if(v.length<=60)return v;
      }
    }
    return '';
  }
  function extractIssueDate(lines){
    // Chỉ đọc ngày trong vùng tiêu đề; loại các dòng căn cứ pháp lý, số công văn dẫn chiếu.
    for(var i=0;i<Math.min(lines.length,20);i++){
      var l=normalizeHeaderLine(lines[i]);
      if(/căn\s+cứ|theo\s+công\s+văn|thực\s+hiện\s+công\s+văn|kính\s+gửi/i.test(l))continue;
      var m=l.match(/(?:^|[,，\s])ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})\s+năm\s+(20\d{2})\b/i)
        ||l.match(/(?:^|[,，\s])ngày\s+(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(20\d{2})\b/i);
      if(m){var date=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');if(isValidDate(date))return date;}
    }
    return '';
  }
  function extractSummary(lines){
    for(var i=0;i<Math.min(lines.length,45);i++){
      var l=normalizeHeaderLine(lines[i]);
      var m=l.match(/(?:^|\s)(?:V\s*\/\s*v|Về\s+việc)\s*[:：]?\s*(.*)$/i);
      if(!m)continue;
      var fragments=[m[1].trim()];
      for(var j=i+1;j<Math.min(lines.length,i+6);j++){
        var next=normalizeHeaderLine(lines[j]);
        if(/^(Kính\s+gửi|Căn\s+cứ|Số\s*:|Nơi\s+nhận|Điều\s+1|QUYẾT\s+ĐỊNH|CỘNG\s+HÒA|ỦY\s+BAN)/i.test(next))break;
        if(fragments.join(' ').length>240)break;
        fragments.push(next);
      }
      var summary=fragments.join(' ').replace(/\s+/g,' ').trim();
      if(summary.length>=8)return summary.slice(0,350);
    }
    // Không lấy nội dung phần mở đầu làm trích yếu nếu không rõ trường V/v.
    return '';
  }
  function pdfHeaderMetadata(items,pageHeight,pageWidth){
    // Đọc khung tiêu đề PDF theo tọa độ. Hỗ trợ các số/chữ ký số bị tách thành text-item riêng.
    const width=pageWidth||595, height=pageHeight||842, mid=width*0.48;
    const atoms=(items||[]).filter(it=>it&&it.str&&it.str.trim()&&it.transform).map(it=>({
      text:it.str.trim().normalize('NFC'),x:it.transform[4],y:height-it.transform[5],w:it.width||0
    })).filter(it=>it.y>35&&it.y<205);
    function rows(items,tolerance){
      const result=[];
      items.slice().sort((a,b)=>a.y-b.y||a.x-b.x).forEach(it=>{
        let target=result.find(row=>Math.abs(row.y-it.y)<=tolerance);
        if(!target){target={y:it.y,items:[]};result.push(target);}
        target.items.push(it);
      });
      return result.sort((a,b)=>a.y-b.y).map(row=>{
        row.items.sort((a,b)=>a.x-b.x);
        let text='',end=null;
        row.items.forEach(it=>{if(text&&end!==null&&it.x-end>2)text+=' ';text+=it.text;end=Math.max(end===null?0:end,it.x+it.w);});
        return {y:row.y,text:text.replace(/\s+/g,' ').trim(),items:row.items};
      });
    }
    const left=rows(atoms.filter(it=>it.x<mid&&it.y<165),5);
    const right=rows(atoms.filter(it=>it.x>=mid&&it.y<165),5);
    const all=rows(atoms.filter(it=>it.y<165),5);
    function compact(s){return s.replace(/\s*\/\s*/g,'/').replace(/\s*[-–]\s*/g,'-').replace(/\s+/g,'').toUpperCase();}
    let SoKyHieu='',NgayBanHanh='',CoQuan='',TrichYeu='';
    // Dòng 'Số:' có thể được in ở y=109, nhưng giá trị 6300 thuộc lớp chữ riêng ở y=111.
    let sr=left.find(r=>/S\s*ố\s*[:：]/i.test(r.text));
    if(sr){
      const near=atoms.filter(it=>it.x<mid&&Math.abs(it.y-sr.y)<=7).sort((a,b)=>a.x-b.x);
      const t=near.map(it=>it.text).join(' ');
      const n=t.match(/\b(\d{1,7})\b/);
      const suffix=t.match(/\/\s*([A-Za-zÀ-Ỵà-ỵĐđ0-9]+(?:\s*[-–]\s*[A-Za-zÀ-Ỵà-ỵĐđ0-9]+)*)/);
      if(n&&suffix)SoKyHieu=compact(n[1]+'/'+suffix[1]);
    }
    // Dòng ngày có thể bị lệch baseline 2-4 điểm (ngày 30 nằm y=114, phần còn lại y=111).
    const dr=right.find(r=>/ngày/i.test(r.text)&&/tháng/i.test(r.text)&&/năm/i.test(r.text));
    if(dr){
      const near=atoms.filter(it=>it.x>=mid&&Math.abs(it.y-dr.y)<=7).sort((a,b)=>a.x-b.x);
      const t=near.map(it=>it.text).join(' ').replace(/\s+/g,' ');
      const match=t.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/i);
      if(match){const d=match[3]+'-'+match[2].padStart(2,'0')+'-'+match[1].padStart(2,'0');if(isValidDate(d))NgayBanHanh=d;}
    }
    // Chỉ dùng cột trái TRƯỚC dòng số văn bản, loại quốc hiệu ở cột phải.
    const top=left.filter(r=>r.y<(sr?sr.y-8:115));
    const child=top.find(r=>/^(SỞ|PHÒNG|BAN|TRUNG TÂM)\s/i.test(r.text));
    const parent=top.find(r=>/^(UBND|ỦY BAN|UỶ BAN|BỘ)\s/i.test(r.text));
    if(child){CoQuan=child.text.replace(/\s+/g,' ');if(parent&&/^UBND\s+TỈNH\s+THÁI\s+NGUYÊN$/i.test(parent.text)&&/^SỞ GIÁO DỤC VÀ ĐÀO TẠO$/i.test(CoQuan))CoQuan+=' tỉnh Thái Nguyên';}
    else if(parent){const next=top.find(r=>r.y>parent.y&&r.y-parent.y<32&&/^(XÃ|PHƯỜNG|TỈNH|HUYỆN)\s+/i.test(r.text));CoQuan=parent.text+(next?' '+next.text:'');}
    // Trích yếu nhiều dòng nằm dưới dòng số, trong cột trái.
    const start=left.findIndex(r=>/^V\s*\/\s*v(?:\s|$)|^Về việc\b/i.test(r.text));
    if(start>=0){
      const parts=[];
      for(let j=start;j<Math.min(start+6,left.length);j++){
        const cur=left[j];if(j>start&&(cur.y-left[j-1].y>24||/^(Kính gửi|Căn cứ|Số:)/i.test(cur.text)))break;
        parts.push(cur.text);
      }
      TrichYeu=parts.join(' ').replace(/^V\s*\/\s*v\s*/i,'').replace(/^Về việc\s*/i,'').replace(/\s+/g,' ').trim();
    }
    return {SoKyHieu,NgayBanHanh,CoQuan,TrichYeu,debugLeft:left.map(x=>x.text).join('\n'),debugRight:right.map(x=>x.text).join('\n')};
  }
  // Bộ nhận diện bổ trợ định dạng văn bản hành chính, dùng chung cho hai loại.
  function outgoingMetaV34(raw, header) {
    const text=String(raw||'').normalize('NFC').replace(/\u00a0/g,' ');
    const lines=text.split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
    const top=lines.slice(0,65);
    const compact=x=>String(x||'').replace(/\s*\/\s*/g,'/').replace(/\s*[-–—]\s*/g,'-').replace(/\s+/g,'').toUpperCase();
    const clean=x=>String(x||'').replace(/\s+/g,' ').trim();
    const known={SoKyHieu:'',NgayBanHanh:'',CoQuan:'',TrichYeu:''};
    const strong=Object.assign({},header||{});
    // Số văn bản: ưu tiên khu vực gần nhãn "Số", tránh nhặt số công văn viện dẫn ở nội dung.
    for(let i=0;i<Math.min(top.length,28)&&!known.SoKyHieu;i++){
      if(!/(?:^|\s)S\s*ố\s*[:：]?\s*(?:\d|$)/i.test(top[i]))continue;
      const context=[top[i],top[i+1]||'',top[i+2]||''].join(' ');
      const m=context.match(/(?:S\s*ố\s*[:：]?\s*)?(\d{1,7})\s*\/\s*([A-ZÀ-ỴĐa-zđ0-9]{2,}(?:\s*[-–—]\s*[A-ZÀ-ỴĐa-zđ0-9]{1,}){0,7})/i);
      if(m)known.SoKyHieu=compact(m[1]+'/'+m[2]);
    }
    // Một vài PDF ký số đặt nhãn Số và phần số cách nhau trong lớp chữ.
    if(!known.SoKyHieu&&strong.SoKyHieu)known.SoKyHieu=strong.SoKyHieu;
    for(let i=0;i<Math.min(top.length,24)&&!known.NgayBanHanh;i++){
      const cur=top[i];
      if(/căn cứ|theo|kính gửi|thực hiện/i.test(cur))continue;
      const context=[cur,top[i+1]||''].join(' ');
      let m=context.match(/(?:^|[,，\s])ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/i)
        || context.match(/(?:^|[,，\s])ngày\s*(\d{1,2})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(20\d{2})/i);
      if(m){let date=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');if(isValidDate(date))known.NgayBanHanh=date;}
    }
    if(!known.NgayBanHanh&&strong.NgayBanHanh)known.NgayBanHanh=strong.NgayBanHanh;
    // Cơ quan: các văn bản đi thường phát hành trực tiếp bởi UBND xã hoặc Phòng VHXH.
    // Giới hạn ở tiêu đề, không lấy cơ quan được kính gửi hoặc nơi nhận.
    const idxNumber=top.findIndex(x=>/^S\s*ố\s*[:：]?/i.test(x));
    let agencyTop=top.slice(0,idxNumber>=0?idxNumber:Math.min(top.length,12));
    agencyTop=agencyTop.filter(x=>!/CỘNG\s*HÒA|ĐỘC\s*LẬP|HẠNH\s*PHÚC|^[–—-]+$|^THÁI\s*NGUYÊN\s*,?\s*ngày/i.test(x));
    let agency=agencyTop.find(x=>/^(?:ỦY|UỶ)\s*BAN\s*NHÂN\s*DÂN\s+(?:XÃ|PHƯỜNG|TỈNH)(?=\s|$)/i.test(x))
      ||agencyTop.find(x=>/^UBND\s+(?:XÃ|PHƯỜNG|TỈNH)(?=\s|$)/i.test(x))
      ||agencyTop.find(x=>/^PHÒNG\s+VĂN\s*H[ÓO]A\s*[-–]\s*XÃ\s*HỘI/i.test(x))
      ||agencyTop.find(x=>/^PHÒNG\s+|^BAN\s+|^TRUNG\s+TÂM\s+/i.test(x));
    if(agency)known.CoQuan=clean(agency.split(/(?=CỘNG\s*HÒA|ĐỘC\s*LẬP)/i)[0]);
    if(!known.CoQuan&&strong.CoQuan)known.CoQuan=strong.CoQuan;
    // Trích yếu: công văn "V/v" và các loại Kế hoạch, Báo cáo, Quyết định, Tờ trình.
    // Không lấy phần "Căn cứ..." và không tự tạo tiêu đề khi thiếu.
    for(let i=0;i<Math.min(top.length,55)&&!known.TrichYeu;i++){
      const x=top[i];
      let m=x.match(/(?:^|\s)(?:V\s*\/\s*v|Về\s+việc)\s*[:：]?\s*(.*)$/i);
      if(!m)continue;
      let parts=[m[1].trim()];
      for(let j=i+1;j<Math.min(top.length,i+5);j++){
        if(/^(Kính\s+gửi|Căn\s+cứ|Nơi\s+nhận|Điều\s+1|QUYẾT\s+ĐỊNH|Số\s*[:：]|ỦY\s+BAN)/i.test(top[j]))break;
        if(parts.join(' ').length>250)break;
        parts.push(top[j]);
      }
      const result=clean(parts.join(' '));if(result.length>=8)known.TrichYeu=result.slice(0,350);
    }
    if(!known.TrichYeu){
      const kind=/^(KẾ\s*HOẠCH|BÁO\s*CÁO|TỜ\s*TRÌNH|QUYẾT\s*ĐỊNH|THÔNG\s*BÁO|GIẤY\s*MỜI|CÔNG\s*VĂN|CHƯƠNG\s*TRÌNH|PHƯƠNG\s*ÁN)$/i;
      for(let i=0;i<Math.min(top.length,55);i++){
        if(!kind.test(top[i]))continue;
        const parts=[];
        for(let j=i+1;j<Math.min(top.length,i+5);j++){
          if(/^(Căn\s+cứ|Kính\s+gửi|Điều\s+1|Nơi\s+nhận|QUYẾT\s+ĐỊNH|Số\s*[:：]|[IVX]+\s*[.\-])/i.test(top[j]))break;
          if(parts.join(' ').length>250)break;
          parts.push(top[j]);
        }
        const result=clean(parts.join(' '));
        if(result.length>=10){known.TrichYeu=result.slice(0,350);break;}
      }
    }
    if(!known.TrichYeu&&strong.TrichYeu)known.TrichYeu=strong.TrichYeu;
    return known;
  }
  // V3.5: Nhận diện chung cả văn bản đến và đi. Cơ quan ban hành chỉ lấy ở đầu trang.
  // V3.6: chỉ nhận cơ quan từ vùng tiêu đề, không ghép quốc hiệu vào tên cơ quan.
  function agencyUnifiedV35(raw,header){
    const clean=s=>String(s||'').normalize('NFC').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
    const left=String((header||{}).debugLeft||'').split(/\r?\n/).map(clean).filter(Boolean);
    const rawLines=String(raw||'').split(/\r?\n/).map(clean).filter(Boolean);
    const number=(header||{}).SoKyHieu||extractDocNumber(rawLines)||'';
    // Chữ CỘNG HÒA có thể bị gộp chung với UBND do PDF đọc hai cột sai thứ tự.
    const forbidden=/(?:CỘNG\s*(?:HÒA|HOÀ)?|HÒA\s*XÃ\s*HỘI|ĐỘC\s*LẬP|HẠNH\s*PHÚC|KÍNH\s*GỬI|NƠI\s*NHẬN|QUỐC\s*HIỆU)/i;
    const normalize=s=>clean(s).replace(/^UBND\s+/i,'ỦY BAN NHÂN DÂN ');
    function sanitize(s){
      let v=normalize(s).split(/(?=CỘNG\s*(?:HÒA|HOÀ)?|ĐỘC\s*LẬP|HẠNH\s*PHÚC|Kính\s*gửi|Số\s*[:：])/i)[0].trim();
      if(forbidden.test(v)||v.length>110)return '';
      if(/^(?:ỦY|UỶ)\s*BAN\s*NHÂN\s*DÂN\s*$/i.test(v))return ''; // chưa có địa danh
      return v;
    }
    function find(lines){
      const stop=lines.findIndex(s=>/^S\s*ố\s*[:：]/i.test(s));
      const top=lines.slice(0,Math.min(stop>=0?stop:lines.length,22));
      const matches=[];
      for(let i=0;i<top.length;i++){
        const s=clean(top[i]), next=clean(top[i+1]||'');
        const candidates=[];
        // Ưu tiên tên cơ quan chuyên môn cấp Sở, Bộ, Phòng ghi trên tiêu đề.
        if(/^(SỞ|BỘ|PHÒNG|TRUNG\s*TÂM|CHI\s*CỤC|VĂN\s*PHÒNG|BAN\s*QUẢN\s*LÝ)\s+[\p{L}]/iu.test(s))candidates.push({value:s,rank:120});
        if(/^(SỞ|BỘ|PHÒNG|TRUNG\s*TÂM|CHI\s*CỤC|VĂN\s*PHÒNG)$/iu.test(s)&&next&&!forbidden.test(next))candidates.push({value:s+' '+next,rank:125});
        // UBND phải đi kèm cấp và địa danh rõ ràng, không chấp nhận 'ỦY BAN NHÂN DÂN CỘNG'.
        if(/^(?:ỦY|UỶ)\s*BAN\s*NHÂN\s*DÂN\s+(XÃ|PHƯỜNG|TỈNH|HUYỆN|THÀNH\s*PHỐ|THỊ\s*TRẤN)\s+[\p{L}]/iu.test(s))candidates.push({value:s,rank:105});
        if(/^(?:ỦY|UỶ)\s*BAN\s*NHÂN\s*DÂN\s*$/i.test(s)&&/^(XÃ|PHƯỜNG|TỈNH|HUYỆN|THÀNH\s*PHỐ|THỊ\s*TRẤN)\s+[\p{L}]/iu.test(next))candidates.push({value:s+' '+next,rank:108});
        if(/^UBND\s+(XÃ|PHƯỜNG|TỈNH|HUYỆN)\s+[\p{L}]/iu.test(s))candidates.push({value:s,rank:105});
        // OCR có thể ghép nhầm tên UBND và quốc hiệu cùng dòng: chỉ lấy mảnh độc lập đủ cấp+địa danh.
        for(const c of candidates){
          const v=sanitize(c.value);
          if(v && !forbidden.test(v) && !/\b(?:CỘNG|HÒA|HOÀ)$/.test(v))matches.push({value:v,rank:c.rank});
        }
      }
      matches.sort((a,b)=>b.rank-a.rank);
      return matches[0]?matches[0].value:'';
    }
    // Ưu tiên khung cột trái PDF. Nếu kết quả trái không phù hợp ký hiệu, thử chữ toàn trang.
    const fromLeft=find(left), fromRaw=find(rawLines);
    const isSoGD=s=>/^SỞ\s+GIÁO\s+DỤC\s+VÀ\s+ĐÀO\s+TẠO/i.test(s);
    const isSoCode=/\/SGD(?:Đ|D)T(?:-|$)/i.test(number);
    if(isSoCode){
      if(isSoGD(fromLeft))return fromLeft;
      if(isSoGD(fromRaw))return fromRaw;
      // Không khẳng định một tên UBND khi số hiệu thuộc Sở Giáo dục và Đào tạo.
      return '';
    }
    if(fromLeft)return fromLeft;
    if(fromRaw)return fromRaw;
    // Không sử dụng header.CoQuan cũ nếu nó đã bị ghép quốc hiệu.
    return '';
  }
  // V3.7: Bốn trường được lấy độc lập. Ngày ban hành phải nằm ở DÒNG ĐỊA DANH,
  // không lấy bất kỳ ngày tháng trong phần giao nhiệm vụ, kể cả ở đầu văn bản.
  function issueDateV37(raw,header){
    const h=header||{};
    // Dữ liệu tách theo toạ độ vùng tiêu đề phải của trang đầu có độ tin cậy cao nhất.
    if(isValidDate(h.NgayBanHanh||''))return h.NgayBanHanh;
    const lines=cleanPdfText(raw).split('\n').slice(0,35);
    const prefix=/(?:^|[\s,])(?:[A-ZÀ-ỴĐ][\p{L}]{1,}(?:\s+[A-ZÀ-ỴĐ][\p{L}]{1,}){0,4})\s*,\s*ngày\s*/iu;
    // Chỉ chấp nhận cụm «<địa danh>, ngày ...»; tuyệt đối không lấy «trước ngày».
    for(let i=0;i<lines.length;i++){
      const line=lines[i].replace(/\s+/g,' ').trim();
      if(/(?:trước|đến|hạn|hoàn thành|báo cáo|gửi về|phải|chậm nhất)\s+ngày/i.test(line))continue;
      const pos=line.search(prefix);
      if(pos<0)continue;
      const part=line.slice(pos);
      const m=part.match(/,\s*ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/i)
        ||part.match(/,\s*ngày\s*(\d{1,2})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(20\d{2})/i);
      if(m){const d=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');if(isValidDate(d))return d;}
    }
    return ''; // Không điền bừa ngày chỉ đạo/hạn xử lý.
  }
  // V3.10: Chỉ phân tích dải ngày ở góc PHẢI phía trên trang 1 đã OCR.
  // Chữ số 1 in nghiêng ở một số PDF được OCR đọc thành /, I, l hoặc |.
  // Không áp dụng phép sửa này cho nội dung văn bản / ngày hạn.
  function parseOcrHeaderDateV310(ocrText){
    const ascii=String(ocrText||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d')
      .replace(/[\u00a0\u200b]/g,' ').replace(/[ \t]+/g,' ');
    // OCR có thể xuống dòng giữa ngày, tháng và năm nhưng trong phần đầu có dòng địa danh.
    const chunks=ascii.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    for(let i=0;i<chunks.length;i++){
      const s=chunks.slice(i,i+3).join(' ');
      if(!/\bngay\b/i.test(chunks[i]) || !/\bthang\b/i.test(s) || !/\bnam\b/i.test(s))continue;
      let m=s.match(/\bngay\s*([0-9Iil|/!]{1,3})\s*thang\s*(\d{1,2})\s*nam\s*(20\d{2})\b/i);
      if(!m)continue;
      const raw=m[1];
      // Chỉ chỉnh ký tự OCR giống số 1 khi nằm TRONG cụm ngày ban hành.
      const dayText=raw.replace(/[Iil|/!]/g,'1');
      if(!/^\d{1,2}$/.test(dayText))continue;
      const d=m[3]+'-'+m[2].padStart(2,'0')+'-'+dayText.padStart(2,'0');
      if(isValidDate(d))return d;
    }
    return '';
  }
  // V3.11: Khi OCR trả về ngày không có thật (ví dụ 37), không tự đoán thành 31.
  // Chỉ trích xuất tháng/năm từ dải tiêu đề, để người sử dụng xác nhận chữ số ngày từ PDF gốc.
  function issueDateUncertainV311(ocrText){
    const ascii=String(ocrText||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d');
    const s=ascii.replace(/\s+/g,' ');
    const m=s.match(/\bngay\s*([0-9Il|/!]{1,3})\s*[:.,;]?\s*thang\s*(\d{1,2})\s*nam\s*(20\d{2})\b/i);
    if(!m)return null;
    const dayRaw=m[1], month=Number(m[2]), year=Number(m[3]);
    if(month<1||month>12)return null;
    const numericDay=Number(dayRaw.replace(/[Il|/!]/g,'1'));
    const maxDay=new Date(Date.UTC(year,month,0)).getUTCDate();
    if(numericDay>=1&&numericDay<=maxDay)return null;
    return {dayRaw:dayRaw,month:month,year:year,maxDay:maxDay};
  }
  // V3.9: Khôi phục tên cơ quan ở hai dòng ĐỘC LẬP tại đầu văn bản.
  // Không bao giờ suy tên cơ quan từ số hiệu hoặc phần công văn viện dẫn.
  function agencyFromHeaderV39(raw,h){
    const clean=s=>String(s||'').normalize('NFC').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
    const candidates=[String((h||{}).debugLeft||''),String(raw||'')];
    for(const block of candidates){
      const lines=block.split(/\r?\n/).map(clean).filter(Boolean).slice(0,16);
      const stop=lines.findIndex(s=>/^S\s*ố\s*[:：]/i.test(s));
      const top=lines.slice(0,stop>=0?stop:Math.min(9,lines.length));
      for(let i=0;i<top.length;i++){
        const a=top[i].split(/CỘNG\s*HÒA|CỘNG\s*HOÀ/i)[0].trim();
        const b=(top[i+1]||'').split(/Độc\s*lập|CỘNG\s*HÒA|CỘNG\s*HOÀ/i)[0].trim();
        if(/^(?:ỦY|UỶ)\s*BAN\s*NHÂN\s*DÂN$/iu.test(a)&&/^(?:XÃ|PHƯỜNG|TỈNH|HUYỆN|THÀNH\s*PHỐ|THỊ\s*TRẤN)\s+\p{L}/iu.test(b))return clean(a+' '+b);
        if(/^UBND$/iu.test(a)&&/^(?:XÃ|PHƯỜNG|TỈNH|HUYỆN)\s+\p{L}/iu.test(b))return clean('ỦY BAN NHÂN DÂN '+b);
        if(/^(?:SỞ|PHÒNG|BỘ|CHI\s*CỤC|TRUNG\s*TÂM)\s+\p{L}/iu.test(a))return a;
      }
    }
    return '';
  }
  // V3.8: Phân tách 4 trường từ vùng tiêu đề trang đầu; KHÔNG dò thân văn bản
  // để lấp số văn bản hay ngày ban hành thiếu trong lớp chữ PDF.
  function unifiedMetaV35(raw,header){
    const h=header||{};
    const left=String(h.debugLeft||'');
    const right=String(h.debugRight||'');
    const lines=cleanPdfText(raw).split('\n');
    const headerLines=lines.slice(0,Math.max(0,lines.findIndex(x=>/^Kính\s+gửi\s*:/i.test(x)))||14);
    const leftLines=left?left.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):headerLines;
    const no=(function(){
      // Trong PDF lớp chữ có thể chỉ có «Số: /UBND-VHXH»;
      // tuyệt đối KHÔNG lấy 10150/TCTTKĐA được nhắc ở phần nội dung.
      const ls=(left||headerLines.join('\n')).split(/\r?\n/);
      for(let i=0;i<Math.min(ls.length,16);i++){
        if(!/^\s*S\s*ố\s*[:：]/i.test(ls[i]))continue;
        const m=(ls[i]+' '+(ls[i+1]||'')).match(/S\s*ố\s*[:：]\s*(\d{1,7})\s*\/\s*([\p{L}0-9]+(?:\s*[-–]\s*[\p{L}0-9]+)*)/iu);
        if(m)return (m[1]+'/'+m[2]).replace(/\s+/g,'').replace(/–/g,'-');
      }
      return '';
    })();
    const agency=(function(){
      const arr=leftLines.map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
      const top=arr.slice(0,Math.max(0,arr.findIndex(x=>/^S\s*ố\s*:/i.test(x)))||8);
      for(let i=0;i<top.length;i++){
        const a=top[i],b=top[i+1]||'';
        if(/^(?:ỦY|UỶ)\s*BAN\s*NHÂN\s*DÂN\s*$/i.test(a)&&/^(?:XÃ|PHƯỜNG|TỈNH|HUYỆN|THÀNH PHỐ|THỊ TRẤN)\s+[\p{L}]/iu.test(b))return a+' '+b;
        if(/^UBND\s*$/i.test(a)&&/^(?:XÃ|PHƯỜNG|TỈNH|HUYỆN)\s+[\p{L}]/iu.test(b))return 'ỦY BAN NHÂN DÂN '+b;
        if(/^(?:SỞ|BỘ|PHÒNG|CHI CỤC|TRUNG TÂM|BAN QUẢN LÝ)\s+[\p{L}]/iu.test(a))return a;
        if(/^(?:ỦY|UỶ)\s*BAN\s*NHÂN\s*DÂN\s+(?:XÃ|PHƯỜNG|TỈNH|HUYỆN)\s+[\p{L}]/iu.test(a))return a;
      }
      return '';
    })();
    const issue=issueDateV37(right||headerLines.join('\n'),null)||issueDateV37('',h);
    const summary=(function(){
      const text=left||headerLines.join('\n');
      return extractTypedTitleV313(raw)||extractSummary(text.split(/\r?\n/))||'';
    })();
    // Header toạ độ ưu tiên, nhưng vẫn phải có mặt đủ số và ngày thật.
    return {SoKyHieu:no||h.SoKyHieu||'',NgayBanHanh:issue,
      CoQuan:agencyFromHeaderV39(raw,h)||agency||agencyUnifiedV35(raw,h)||'',TrichYeu:summary||h.TrichYeu||''};
  }
  // V3.13: Tiêu đề của KẾ HOẠCH/BÁO CÁO/QUYẾT ĐỊNH nằm DƯỚI tên loại,
  // không phải ở dòng V/v như công văn. Chỉ đọc phần trước Căn cứ/Mục đích.
  function extractTypedTitleV313(raw){
    const lines=String(raw||'').split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
    const labels=/^(KẾ\s*HOẠCH|BÁO\s*CÁO|QUYẾT\s*ĐỊNH|THÔNG\s*BÁO|TỜ\s*TRÌNH|CHƯƠNG\s*TRÌNH)$/iu;
    const stop=/^(Căn\s*cứ|Theo\s+đề\s+nghị|Kính\s+gửi|I\s*[.\-–]\s*|1\.\s*Mục\s*đích|Điều\s+1\b|Nơi\s+nhận)/iu;
    const noise=/^(Số\s*:|[^,]{1,80},\s*ngày\s+\d|Độc\s*lập|CỘNG\s*HÒA|ỦY\s*BAN|UỶ\s*BAN)/iu;
    let at=-1;
    for(let i=0;i<Math.min(lines.length,28);i++)if(labels.test(lines[i])){at=i;break;}
    if(at<0)return '';
    const fragments=[];
    for(let j=at+1;j<Math.min(lines.length,at+9);j++){
      if(stop.test(lines[j]) || noise.test(lines[j]))break;
      fragments.push(lines[j]);
      if(fragments.join(' ').length>390)break;
    }
    const title=fragments.join(' ').replace(/\s+/g,' ').trim();
    return title.length>=10?title.slice(0,500):'';
  }
  function extractPlanTimeCandidatesV313(raw){
    // Đây là MỐC HOẠT ĐỘNG, KHÔNG tự coi là hạn pháp lý hoặc hạn báo cáo.
    const text=String(raw||'').normalize('NFC').replace(/\u00a0/g,' ');
    const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    // Bỏ phần căn cứ và ngày kỷ niệm xuất hiện trong chính tên kế hoạch.
    let start=lines.findIndex(x=>/^II\s*[.\-–]\s*NỘI\s*DUNG/i.test(x));
    if(start<0)start=lines.findIndex(x=>/^I\s*[.\-–]\s*MỤC\s*ĐÍCH/i.test(x));
    if(start<0)return {dates:[],periods:[]};
    const body=lines.slice(start).join('\n');
    // Ghép các dòng trong từng ý, ngắt tại đầu tiểu mục hoặc dấu đầu dòng.
    const segments=body.split(/\n(?=\s*(?:[-+]|\d+(?:\.\d+)*[.)]|[IVX]+\s*[.\-–]))/u)
      .map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
    const out=[],seen=new Set(),monthItems=[],seenPeriod=new Set();
    const dateRx=/(?:ngày\s*)?(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(20\d{2})|ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/giu;
    const timeWords=/(?:thời\s*gian|thực\s*hiện|tổ\s*chức|dự\s*kiến|từ\s*ngày|đến\s*ngày|đợt\s*thi\s*đua|trong\s*tháng|vào\s*tháng|kỷ\s*niệm|trưng\s*bày|tham\s*gia|hoàn\s*thành|lễ\s*kỷ\s*niệm)/iu;
    for(const segment of segments){
      if(!timeWords.test(segment))continue;
      // Không tạo lịch theo ngày sinh nhật/truyền thống trong tên sự kiện.
      const s=segment.replace(/\(\s*15\s*\/\s*4\s*\/\s*1947\s*[-–]\s*15\s*\/\s*4\s*\/\s*2027\s*\)/g,'');
      const hits=[];let match;dateRx.lastIndex=0;
      while((match=dateRx.exec(s))){
        const day=+(match[1]||match[4]),month=+(match[2]||match[5]),year=+(match[3]||match[6]);
        const iso=String(year)+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
        if(!isValidDate(iso))continue;
        // Không suy ngày công văn dẫn chiếu là lịch hoạt động.
        const before=s.slice(Math.max(0,match.index-65),match.index).toLowerCase();
        if(/(?:kế\s*hoạch\s*số|công\s*văn\s*số|tờ\s*trình\s*số|theo\s*đề\s*nghị)[^.;]{0,55}$/iu.test(before))continue;
        hits.push({date:iso,index:match.index});
      }
      if(hits.length && out.length<18){
        // Với khoảng 'từ ... đến ...', đánh dấu mốc bắt đầu và kết thúc hoạt động.
        hits.slice(0,4).forEach((h,i)=>{
          const key=h.date+'|'+segment.slice(0,55);if(seen.has(key))return;seen.add(key);
          let prefix='Mốc hoạt động – cần xác nhận';
          if(hits.length>1&&i===0)prefix='Bắt đầu hoạt động – cần xác nhận';
          if(hits.length>1&&i===hits.length-1)prefix='Kết thúc hoạt động – cần xác nhận';
          out.push({TenMoc:prefix,NgayHan:h.date,CanCu:segment.slice(0,1050),Nguon:'KE_HOACH',LoaiMoc:'HOAT_DONG'});
        });
      }
      // Chỉ có tháng/quý: không thể gán bừa ngày 01 hay ngày cuối tháng.
      if(!hits.length){
        const re=/(?:quý\s*(?:I{1,3}|IV|[1-4])\s*\/\s*20\d{2}|tháng\s*\d{1,2}\s*\/\s*20\d{2}|tháng\s*\d{1,2}\s*năm\s*20\d{2})/giu;
        const matches=s.match(re)||[];
        if(matches.length){const key=matches.join('|')+'|'+segment.slice(0,55);if(!seenPeriod.has(key)){seenPeriod.add(key);monthItems.push({KyHan:matches.join(' – '),CanCu:segment.slice(0,800)});}}
      }
    }
    return {dates:out.slice(0,18),periods:monthItems.slice(0,18)};
  }
  // V3.15: Đọc trang đầu theo tọa độ từng mảnh chữ PDF, không suy đoán từ nội dung thân văn bản.
  // Chỉ xử lý phần đầu trang và các văn bản có nhan đề hành chính rõ ràng.
  function pdfFirstPageStructuredV315(items,pageWidth,pageHeight){
    const width=pageWidth||595,height=pageHeight||842, middle=width*.41;
    const words=(items||[]).filter(o=>o&&o.str&&o.str.trim()&&o.transform).map(o=>({
      t:String(o.str).normalize('NFC').trim(),x:Number(o.transform[4]),
      y:height-Number(o.transform[5]),w:Number(o.width||0)
    })).filter(o=>Number.isFinite(o.x)&&Number.isFinite(o.y)&&o.y>=35&&o.y<235);
    const lines=(arr,tol)=>{
      const rows=[];
      arr.slice().sort((a,b)=>a.y-b.y||a.x-b.x).forEach(o=>{
        let row=rows.find(r=>Math.abs(r.y-o.y)<=tol);
        if(!row){row={y:o.y,words:[]};rows.push(row);}
        row.words.push(o);
      });
      return rows.sort((a,b)=>a.y-b.y).map(r=>{
        r.words.sort((a,b)=>a.x-b.x);
        let text='',end=-1;
        r.words.forEach(o=>{if(text&&o.x-end>2.2)text+=' ';text+=o.t;end=Math.max(end,o.x+o.w);});
        return {y:r.y,text:text.replace(/\s+/g,' ').trim(),words:r.words};
      });
    };
    const left=lines(words.filter(x=>x.x<middle),5.5);
    const right=lines(words.filter(x=>x.x>=middle),5.5);
    const all=lines(words,5.5);
    const numberRow=left.find(x=>/\bS\s*ố\s*[:：]/iu.test(x.text));
    let number='',date='',agency='',title='';
    if(numberRow){
      const adjacent=words.filter(x=>x.x<middle&&Math.abs(x.y-numberRow.y)<11).sort((a,b)=>a.x-b.x).map(x=>x.t).join(' ');
      const m=adjacent.match(/S\s*ố\s*[:：]\s*(\d{1,7})\s*\/\s*([\p{L}0-9]+(?:\s*[-–]\s*[\p{L}0-9]+)*)/iu);
      if(m)number=(m[1]+'/'+m[2]).replace(/\s+/g,'').replace(/–/g,'-');
    }
    // Ngày: xếp lại cả chữ số tách khỏi nền PDF dù baseline khác 2–6 px.
    // Giới hạn đúng vùng tiêu đề; không đọc ngày trong phần Căn cứ hay triển khai.
    const candidateDates=right.filter(r=>r.y>=75&&r.y<135&&/ngày/i.test(r.text));
    for(const r of candidateDates){
      const near=words.filter(x=>x.x>=middle&&Math.abs(x.y-r.y)<11).sort((a,b)=>a.x-b.x);
      let t=near.map(x=>x.t).join(' ').replace(/\s+/g,' ');
      let m=t.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/iu);
      // Một số PDF ký số giữ nhãn và năm trong 1 text-item, nhưng in riêng
      // số ngày và số tháng thành 2 text-item. Khi đó đọc theo vị trí X.
      if(!m && /ngày/i.test(r.text) && /tháng/i.test(r.text) && /năm\s*(20\d{2})/iu.test(r.text)){
        const year=r.text.match(/năm\s*(20\d{2})/iu)[1];
        const digitAtoms=near.filter(o=>/^\d{1,2}$/.test(o.t));
        if(digitAtoms.length===2){
          const a=digitAtoms[0].t,b=digitAtoms[1].t;
          m=[null,a,b,year];
        }
      }
      if(m){let iso=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');if(isValidDate(iso)){date=iso;break;}}
    }
    // Đầu cột trái, không bao giờ ghép quốc hiệu ở bên phải.
    const topLeft=left.filter(r=>r.y<(numberRow?numberRow.y-5:100));
    for(let i=0;i<topLeft.length;i++){
      const a=topLeft[i].text,b=(topLeft[i+1]||{}).text||'';
      if(/^(?:ỦY|UỶ)\s*BAN\s*NHÂN\s*DÂN$/iu.test(a)&&/^(?:XÃ|PHƯỜNG|TỈNH|HUYỆN)\s+\p{L}/iu.test(b)){agency=a+' '+b;break;}
      if(/^(?:SỞ|BỘ|PHÒNG|CHI CỤC|TRUNG TÂM)\s+\p{L}/iu.test(a)){agency=a;break;}
    }
    // Nhan đề Kế hoạch: lấy tất cả dòng kề sau tên loại, chỉ đến câu Căn cứ.
    const kindIndex=all.findIndex(r=>/^(?:KẾ\s*HOẠCH|BÁO\s*CÁO|QUYẾT\s*ĐỊNH|THÔNG\s*BÁO|TỜ\s*TRÌNH|CHƯƠNG\s*TRÌNH)$/iu.test(r.text));
    if(kindIndex>=0){
      const seg=[];const limit=all[kindIndex].y+105;
      for(let i=kindIndex+1;i<all.length;i++){
        const r=all[i];if(r.y>limit||/^(?:Căn\s+cứ|Kính\s+gửi|I\s*[.\-–]|Điều\s+1)/iu.test(r.text))break;
        seg.push(r.text);
      }
      title=seg.join(' ').replace(/\s+/g,' ').trim().slice(0,480);
    }
    return {SoKyHieu:number,NgayBanHanh:date,CoQuan:agency,TrichYeu:title,
      debugLeft:left.map(r=>r.text).join('\n'),debugRight:right.map(r=>r.text).join('\n'),
      debugTitle:all.filter(r=>r.y>120&&r.y<235).map(r=>r.text).join('\n')};
  }
  // V3.17: đọc chữ số NGÀY và THÁNG là các text item riêng của PDF ký số.
  // Không xử lý OCR // thành 11, không lấy ngày trong phần Căn cứ hay nội dung.
  function issueDateFromPdfAtomsV317(items,pageHeight,pageWidth){
    const h=pageHeight||842,w=pageWidth||595;
    const a=(items||[]).filter(it=>it&&it.str&&it.str.trim()&&it.transform).map(it=>({
      t:String(it.str).normalize('NFC').trim(),x:Number(it.transform[4]),
      y:h-Number(it.transform[5]),width:Number(it.width||0)
    })).filter(it=>Number.isFinite(it.x)&&Number.isFinite(it.y));
    // Dòng địa danh-ngày tháng nằm trong vùng tiêu đề trang thứ nhất.
    const lines=a.filter(it=>it.y>=65&&it.y<=155&&it.x>=w*.38&&
      /ngày/i.test(it.t)&&/tháng/i.test(it.t)&&/năm\s*20\d{2}/i.test(it.t));
    const details=[];
    for(const line of lines){
      const yearMatch=line.t.match(/năm\s*(20\d{2})/i);
      if(!yearMatch)continue;
      // Các atom ngày, tháng có thể có baseline xê dịch vài px so với dòng chữ.
      const near=a.filter(it=>Math.abs(it.y-line.y)<=14&&it.x>=line.x&&it.x<=w*.95)
        .sort((u,v)=>u.x-v.x);
      const digits=near.filter(it=>/^\d{1,2}$/.test(it.t));
      // Nếu PDF đọc được riêng ngày và tháng, chúng phải theo thứ tự trái -> phải,
      // cùng dòng tiêu đề, không nằm trong thân Kế hoạch.
      if(digits.length>=2){
        for(let i=0;i<digits.length-1;i++){
          const d=Number(digits[i].t),m=Number(digits[i+1].t),yr=Number(yearMatch[1]);
          const iso=String(yr)+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
          details.push('atom '+digits[i].t+' / '+digits[i+1].t+' -> '+iso);
          if(isValidDate(iso)&&d>=1&&d<=31&&m>=1&&m<=12)
            return {date:iso,debug:details.join('; ')};
        }
      }
      details.push('không đủ 2 atom số cạnh dòng: '+line.t);
    }
    return {date:'',debug:details.join('; ')||'không tìm thấy dòng địa danh-ngày tháng có năm ở vùng đầu trang'};
  }
  function mergeFirstPageHeaderV315(oldHead,newHead){
    const old=oldHead||{},fresh=newHead||{};
    // Metadata từ cấu trúc tọa độ có ưu tiên, nhưng không làm mất giá trị đã đọc hợp lệ.
    return {
      SoKyHieu:fresh.SoKyHieu||old.SoKyHieu||'',
      NgayBanHanh:fresh.NgayBanHanh||old.NgayBanHanh||'',
      CoQuan:fresh.CoQuan||old.CoQuan||'',
      TrichYeu:fresh.TrichYeu||old.TrichYeu||'',
      debugLeft:fresh.debugLeft||old.debugLeft||'',
      debugRight:fresh.debugRight||old.debugRight||'',
      debugTitle:fresh.debugTitle||''
    };
  }
  // V3.14: Nhận diện các loại Kế hoạch/Báo cáo/Quyết định từ *vùng đầu trang*.
  // Không dùng số/ngày của văn bản dẫn chiếu trong thân văn bản.
  function typedMetaV314(raw,header){
    const ls=String(raw||'').normalize('NFC').split(/\r?\n/)
      .map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
    const hdr=(header||{});
    const first=ls.slice(0,Math.min(55,ls.length));
    const kind=/^(?:KẾ\s*HOẠCH|BÁO\s*CÁO|QUYẾT\s*ĐỊNH|THÔNG\s*BÁO|TỜ\s*TRÌNH|CHƯƠNG\s*TRÌNH)\s*$/iu;
    const ix=first.findIndex(x=>kind.test(x));
    if(ix<0)return {TrichYeu:'',SoKyHieu:'',NgayBanHanh:'',CoQuan:''};
    // Vùng tiêu đề chỉ đến đoạn Căn cứ / I. Mục đích; không lấy các đoạn thực hiện.
    const ending=/^(?:Căn\s*cứ|Theo\s+đề\s+nghị|Kính\s+gửi|Điều\s+1|[IVX]+\s*[.\-–]|\d+[.]\s*(?:Mục\s*đích|Yêu\s*cầu)|UBND\s+.*\s+ban\s+hành)/iu;
    const parts=[];
    for(let j=ix+1;j<Math.min(first.length,ix+11);j++){
      if(ending.test(first[j]))break;
      // Ký hiệu, quốc hiệu và ngày ban hành không phải một phần trích yếu.
      if(/^(?:Số\s*:|(?:ỦY|UỶ)\s+BAN|CỘNG\s+HÒA|CỘNG\s+HOÀ|Độc\s+lập|[^,]{1,80},\s*ngày\s+\d)/iu.test(first[j]))continue;
      parts.push(first[j]);
      if(parts.join(' ').length>480)break;
    }
    const summary=parts.join(' ').replace(/\s+/g,' ').trim().slice(0,480);
    // Chỉ số văn bản ở dòng bắt đầu bằng Số: trước tên loại văn bản.
    let no=hdr.SoKyHieu||'';
    if(!no){
      for(const line of first.slice(0,ix)){
        const m=line.match(/(?:^|\s)S\s*ố\s*[:：]\s*(\d{1,7})\s*\/\s*([\p{L}0-9]+(?:\s*[-–]\s*[\p{L}0-9]+)*)/iu);
        if(m){no=(m[1]+'/'+m[2]).replace(/\s+/g,'').replace(/–/g,'-');break;}
      }
    }
    // Ưu tiên ngày đọc trực tiếp theo tọa độ từ PDF, sau đó chỉ dòng địa danh + ngày
    // trước nhãn KẾ HOẠCH. Không lấy ngày trong 'Căn cứ...' hay tiêu đề kỷ niệm.
    let date=isValidDate(hdr.NgayBanHanh||'')?hdr.NgayBanHanh:'';
    if(!date){
      for(const line of first.slice(0,ix)){
        const m=line.match(/(?:[\p{L}\s]{2,45}),\s*ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/iu);
        if(m){const iso=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');if(isValidDate(iso)){date=iso;break;}}
      }
    }
    // Nhận diện cột trái của phần đầu, không ghép quốc hiệu cột phải.
    let agency='';
    const source=String(hdr.debugLeft||'');
    const rawTop=String(raw||'').split(/\r?\n/).slice(0,24);
    const agencyLines=(source?source.split(/\r?\n/):rawTop)
      .map(x=>x.trimStart().split(/\s{3,}|CỘNG\s*H[ÒO]A|CỘNG\s*HOÀ|Độc\s*lập/iu)[0].trim()).filter(Boolean);
    for(let i=0;i<Math.min(8,agencyLines.length);i++){
      const a=agencyLines[i],b=agencyLines[i+1]||'';
      if(/^(?:ỦY|UỶ)\s*BAN\s*NHÂN\s*DÂN\s*$/iu.test(a)&&/^(?:XÃ|PHƯỜNG|TỈNH|HUYỆN)\s+\p{L}/iu.test(b)){
        agency=a+' '+b;break;
      }
      if(/^(?:SỞ|BỘ|PHÒNG)\s+\p{L}/iu.test(a)){agency=a;break;}
    }
    return {TrichYeu:summary,SoKyHieu:no,NgayBanHanh:date,CoQuan:agency};
  }
  // V3.18: Văn bản Đảng sử dụng một mẫu đầu trang khác văn bản hành chính.
  // Chỉ nhận thông tin từ phần đầu, không lấy ngày/số trong phần nội dung.
  // V3.19: Nhận diện đầu trang văn bản Đảng; không suy số/ngày từ đoạn dẫn chiếu.
  // Trên PDF ký số, phần chữ có thể chỉ ghi "Số -CV/ĐU" và thiếu chữ số thật.
  function partyMetaV318(raw, header){
    const h=header||{};
    const norm=s=>String(s||'').normalize('NFC').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
    const split=s=>String(s||'').split(/\r?\n/).map(norm).filter(Boolean);
    const left=split(h.debugLeft), body=split(raw);
    const right=split(h.debugRight);
    const headerLines=left.length?left.slice(0,20):body.slice(0,18);
    const isParty=headerLines.concat(right.slice(0,4)).some(s=>/ĐẢNG\s*(?:BỘ|ỦY|UỶ)|ĐẢNG\s+CỘNG\s+SẢN\s+VIỆT\s+NAM/iu.test(s));
    if(!isParty)return null;
    const stripRight=s=>norm(s.split(/ĐẢNG\s+CỘNG\s+SẢN\s+VIỆT\s+NAM/iu)[0]);
    let agency='';
    const agencyRx=/ĐẢNG\s*(?:ỦY|UỶ)\s+(?:XÃ|PHƯỜNG|THỊ\s+TRẤN|HUYỆN|TỈNH|THÀNH\s+PHỐ)\s+[\p{L}\s-]{2,70}/iu;
    for(const line of headerLines.slice(0,9)){
      const m=stripRight(line).match(agencyRx);
      if(m){agency=norm(m[0]).replace(/\s+(?:Số|ngày|Kính gửi).*$/iu,'');break;}
    }
    if(!agency){
      for(const line of headerLines.slice(0,8))if(/^ĐẢNG\s+BỘ\s+(?:XÃ|HUYỆN|TỈNH|PHƯỜNG)/iu.test(line)){agency=stripRight(line);break;}
    }
    // Chỉ đọc số bên trên dòng trích yếu, KHÔNG quét toàn văn.
    // Dạng hợp lệ: Số 1339 -CV/ĐU; Số: 53-CV/ĐU; Số 1339-CV/ĐU.
    let number='';
    const numberPattern=/(?:^|\s)S\s*ố\s*[:：.]?\s*(\d{1,7})\s*[-–—]\s*([\p{L}\d]{1,8}\s*\/\s*[\p{L}\d]{1,12})\b/iu;
    for(const line of headerLines.slice(0,14)){
      const m=line.match(numberPattern);
      if(m){number=(m[1]+'-'+m[2]).replace(/\s+/g,'').replace(/[–—]/g,'-');break;}
    }
    // Dữ liệu OCR và chữ gốc nằm ở các nguồn khác nhau; chỉ dùng header nếu đúng mẫu Đảng.
    if(!number && /^\d{1,7}-[\p{L}\d]+\/[\p{L}\d]+$/iu.test(norm(h.SoKyHieu)))number=norm(h.SoKyHieu);
    let date='';
    const dateLines=right.concat(body.slice(0,15));
    for(const line of dateLines){
      if(!/^[\p{L}\s.\-]{2,60},\s*ngày\b/iu.test(line))continue;
      const m=line.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/iu)
        ||line.match(/ngày\s*(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(20\d{2})/iu);
      if(!m)continue;
      const value=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');
      if(isValidDate(value)){date=value;break;}
    }
    // Trích yếu dạng "về việc" không có V/v hay tên loại văn bản.
    // Lấy phần sau "về việc" và các dòng nối tiếp, dừng ngay tại Kính gửi.
    let title='';
    const titleSource=left.length?left:body;
    for(let i=0;i<Math.min(titleSource.length,22);i++){
      const line=norm(titleSource[i]);
      let m=line.match(/^(?:v\s*\/\s*v|về\s+việc)\s*[:：.]?\s*(.*)$/iu);
      if(!m)continue;
      const pieces=[];if(m[1])pieces.push(m[1]);
      for(let j=i+1;j<Math.min(i+8,titleSource.length);j++){
        const next=norm(titleSource[j]);
        if(/^(?:Kính\s+gửi|Căn\s+cứ|Thực\s+hiện|Nơi\s+nhận|Số\s*:|\d+[.]|\*|ĐẢNG\s+CỘNG)/iu.test(next))break;
        if(/^[\p{L}\s.-]{2,48},\s*ngày\b/iu.test(next))break;
        pieces.push(next);
        if(pieces.join(' ').length>380)break;
      }
      title=norm(pieces.join(' ')).replace(/[.;:,\s]+$/,'');break;
    }
    // Các văn bản Đảng có tên loại trên một dòng riêng.
    if(!title){
      const names=/^(?:CÔNG\s+VĂN|THÔNG\s+BÁO|KẾ\s+HOẠCH|BÁO\s+CÁO|CHƯƠNG\s+TRÌNH|QUYẾT\s+ĐỊNH|KẾT\s+LUẬN|NGHỊ\s+QUYẾT|CHỈ\s+THỊ)$/iu;
      const k=titleSource.findIndex(x=>names.test(norm(x)));
      if(k>=0){const pieces=[];
        for(let j=k+1;j<Math.min(k+9,titleSource.length);j++){
          const v=norm(titleSource[j]);
          if(/^(?:Kính\s+gửi|Căn\s+cứ|Thực\s+hiện|Nơi\s+nhận)/iu.test(v))break;
          if(v)pieces.push(v);
        }
        title=norm(pieces.join(' ')).slice(0,450);
      }
    }
    return {SoKyHieu:number,NgayBanHanh:date,CoQuan:agency,TrichYeu:title};
  }
  // V3.21: Phân luồng nhận dạng vùng đầu văn bản của tổ chức Đảng và MTTQ.
  // Chỉ dùng dữ liệu ở đầu trang: không lấy số/ký hiệu từ câu viện dẫn trong thân.
  function orgMetaV321(raw,header){
    const h=header||{};
    const clean=x=>String(x||'').normalize('NFC').replace(/[\u00a0\u200b]/g,' ')
      .replace(/[\t ]+/g,' ').trim();
    const split=x=>String(x||'').split(/\r?\n/).map(clean).filter(Boolean);
    const body=split(raw),left=split(h.debugLeft),right=split(h.debugRight);
    // PDF: ưu tiên tọa độ cột trái; DOCX/TXT: lấy các dòng đầu tiên.
    const source=(left.length?left:body.slice(0,25)).slice(0,24);
    const cut=s=>clean(s.split(/ĐẢNG\s+CỘNG\s+SẢN\s+VIỆT\s+NAM|CỘNG\s+H[ÒO]A\s+XÃ\s+HỘI/iu)[0]);
    const lines=source.map(cut).filter(x=>x&&x!=='*'&&x!=='—'&&x!=='-');
    const beforeNumber=lines.findIndex(x=>/(?:^|\s)S\s*[ốôo]\s*[:：.]?\s*(?:\d|[-–—]|$)/iu.test(x));
    const beforeKind=lines.findIndex(x=>/^(?:CÔNG\s+VĂN|BÁO\s+CÁO|KẾ\s+HOẠCH|THÔNG\s+BÁO|QUYẾT\s+ĐỊNH|NGHỊ\s+QUYẾT|CHỈ\s+THỊ|TỜ\s+TRÌNH|GIẤY\s+MỜI|KẾT\s+LUẬN|HƯỚNG\s+DẪN|CHƯƠNG\s+TRÌNH)\s*$/iu.test(x));
    const headStop=Math.min(beforeNumber<0?20:beforeNumber,beforeKind<0?20:beforeKind);
    const names=lines.slice(0,Math.max(1,Math.min(headStop,16)));
    const partyName=/^(?:ĐẢNG\s*(?:BỘ|ỦY|UỶ)|TỈNH\s*[ỦU][YỶ]|THÀNH\s*[ỦU][YỶ]|HUYỆN\s*[ỦU][YỶ]|CHI\s*BỘ|BAN\s+CHẤP\s+HÀNH\s+TRUNG\s+ƯƠNG|(?:VĂN\s+PHÒNG|BAN\s+TỔ\s+CHỨC|ỦY\s+BAN\s+KIỂM\s+TRA)\s+(?:TỈNH|THÀNH|HUYỆN|ĐẢNG)\s*[ỦU][YỶ])/iu;
    const frontName=/(?:MẶT\s+TRẬN\s+TỔ\s+QUỐC|\bMTTQ\b|BAN\s+CÔNG\s+TÁC\s+MẶT\s+TRẬN)/iu;
    const isFront=names.some(x=>frontName.test(x));
    const isParty=!isFront&&(names.some(x=>partyName.test(x))||right.slice(0,4).some(x=>/ĐẢNG\s+CỘNG\s+SẢN\s+VIỆT\s+NAM/iu.test(x)));
    if(!isParty&&!isFront)return null;
    // Số đầu trang: phải có nhãn "Số"; cho phép số và ký hiệu nằm trên 2 dòng.
    // Không tự thêm chữ số khi lớp chữ PDF hoặc OCR không đọc ra được.
    const noLines=lines.slice(0,Math.min(beforeKind<0?24:beforeKind,24));
    let number='';
    for(let i=0;i<noLines.length;i++){
      if(!/(?:^|\s)S\s*[ốôo]\s*[:：.]?/iu.test(noLines[i]))continue;
      const context=[noLines[i],noLines[i+1]||''].join(' ');
      const m=context.match(/(?:^|\s)S\s*[ốôo]\s*[:：.]?\s*(\d{1,7})\s*([\/\-–—])\s*([\p{L}\d]{1,16}(?:\s*[-–—]\s*[\p{L}\d]{1,16}){0,5}(?:\s*\/\s*[\p{L}\d]{1,16}(?:\s*[-–—]\s*[\p{L}\d]{1,16}){0,5})?)/iu);
      if(!m)continue;
      const candidate=(m[1]+m[2]+m[3]).replace(/\s+/g,'').replace(/[–—]/g,'-');
      if((isParty&&/^\d{1,7}-[\p{L}\d]+\/[\p{L}\d]+(?:-[\p{L}\d]+)*$/iu.test(candidate))||
         (isFront&&/^\d{1,7}\/[\p{L}\d]+(?:-[\p{L}\d]+)*$/iu.test(candidate))||
         (isFront&&/^\d{1,7}-[\p{L}\d]+\/[\p{L}\d]+(?:-[\p{L}\d]+)*$/iu.test(candidate))){number=candidate;break;}
    }
    if(!number){
      // Chỉ chấp nhận số từ tọa độ trang 1 nếu bản thân nó đủ cấu trúc.
      const value=clean(h.SoKyHieu).replace(/\s+/g,'').replace(/[–—]/g,'-');
      if((isParty&&/^\d{1,7}-[\p{L}\d]+\/[\p{L}\d]+(?:-[\p{L}\d]+)*$/iu.test(value))||
         (isFront&&/^\d{1,7}\/[\p{L}\d]+(?:-[\p{L}\d]+)*$/iu.test(value))||
         (isFront&&/^\d{1,7}-[\p{L}\d]+\/[\p{L}\d]+(?:-[\p{L}\d]+)*$/iu.test(value)))number=value;
    }
    const isUnit=x=>/^(?:BAN\s+THƯỜNG\s+TRỰC|BAN\s+CÔNG\s+TÁC\s+MẶT\s+TRẬN|VĂN\s+PHÒNG|BAN\s+TỔ\s+CHỨC|BAN\s+TUYÊN\s+GIÁO|BAN\s+DÂN\s+VẬN|BAN\s+NỘI\s+CHÍNH|BAN\s+TUYÊN\s+GIÁO\s+VÀ\s+DÂN\s+VẬN|(?:ỦY|UỶ)\s+BAN\s+KIỂM\s+TRA|CƠ\s+QUAN\s+(?:ỦY|UỶ)\s+BAN\s+KIỂM\s+TRA|BAN\s+CHỈ\s+ĐẠO|TIỂU\s+BAN)/iu.test(x);
    if(isFront){
      let agency='',unit='';
      const frontRx=/^(?:(?:ỦY|UỶ)\s+BAN\s+(?:TRUNG\s+ƯƠNG\s+)?|CƠ\s+QUAN\s+(?:ỦY|UỶ)\s+BAN\s+)?(?:MẶT\s+TRẬN\s+TỔ\s+QUỐC(?:\s+VIỆT\s+NAM)?|MTTQ(?:\s+VIỆT\s+NAM)?)\b/iu;
      for(let i=0;i<names.length;i++){
        const row=names[i];
        if(frontRx.test(row)){
          agency=row;
          // Có biểu mẫu để riêng "ỦY BAN TRUNG ƯƠNG" và "MTTQ VIỆT NAM".
          if(i>0&&/^(?:ỦY|UỶ)\s+BAN\s+TRUNG\s+ƯƠNG$/iu.test(names[i-1])) agency=names[i-1]+' '+agency;
          const next=names[i+1]||'';
          if(/^(?:TỈNH|THÀNH\s+PHỐ|XÃ|PHƯỜNG|QUẬN|HUYỆN|THỊ\s+TRẤN)\s+[\p{L}\d]/iu.test(next)) agency+=' '+next;
        }
        if(/^BAN\s+CÔNG\s+TÁC\s+MẶT\s+TRẬN/iu.test(row))agency=row;
        if(/^BAN\s+THƯỜNG\s+TRỰC/iu.test(row))unit=row;
      }
      if(agency&&unit)agency+=' - '+unit;
      const kind=typedMetaV314(raw,h),base=unifiedMetaV35(raw,h);
      const date=isValidDate(h.NgayBanHanh||'')?h.NgayBanHanh:(kind.NgayBanHanh||base.NgayBanHanh||'');
      return {SoKyHieu:number,NgayBanHanh:date,CoQuan:agency,TrichYeu:kind.TrichYeu||base.TrichYeu||''};
    }
    const party=partyMetaV318(raw,h)||{};
    const primary=/^(?:ĐẢNG\s*(?:BỘ|ỦY|UỶ)|TỈNH\s*[ỦU][YỶ]|THÀNH\s*[ỦU][YỶ]|HUYỆN\s*[ỦU][YỶ]|CHI\s*BỘ|BAN\s+CHẤP\s+HÀNH\s+TRUNG\s+ƯƠNG)/iu;
    let agency='',parent='';
    for(const row of names){
      if(primary.test(row)){
        // Dòng cấp ủy cụ thể ở dưới có quyền ưu tiên dòng Đảng bộ cấp trên.
        parent=row;agency=row;
      }else if(isUnit(row)){
        agency=/(?:TỈNH|THÀNH|HUYỆN|ĐẢNG)\s*[ỦU][YỶ]/iu.test(row)?row:(parent?parent+' - '+row:row);
      }else if(partyName.test(row)){
        agency=row;
      }
    }
    const date=isValidDate(h.NgayBanHanh||'')?h.NgayBanHanh:(party.NgayBanHanh||'');
    return {SoKyHieu:number,NgayBanHanh:date,CoQuan:agency||party.CoQuan||'',TrichYeu:party.TrichYeu||''};
  }
  // V3.22: Chỉ nhận TRÍCH YẾU của Báo cáo/Kế hoạch... từ khối tiêu đề trang đầu.
  // PDF: đọc thêm khu vực GIỮA TRANG theo tọa độ, không phụ thuộc cột trái.
  // Văn bản chữ/DOCX: lấy các dòng sau TÊN LOẠI, dừng trước phần căn cứ/nội dung.
  function centerTitleTextV322(raw){
    const norm=x=>String(x||'').normalize('NFC').replace(/[\u00a0\u200b]/g,' ')
      .replace(/[ \t]+/g,' ').trim();
    const lines=String(raw||'').split(/\r?\n/).map(norm).filter(Boolean);
    const label=/^(?:BÁO\s*CÁO|KẾ\s*HOẠCH|QUYẾT\s*ĐỊNH|THÔNG\s*BÁO|TỜ\s*TRÌNH|CHƯƠNG\s*TRÌNH|KẾT\s*LUẬN|NGHỊ\s*QUYẾT|CHỈ\s*THỊ|HƯỚNG\s*DẪN|PHƯƠNG\s*ÁN)$/iu;
    const prefix=/^((?:BÁO\s*CÁO|KẾ\s*HOẠCH|QUYẾT\s*ĐỊNH|THÔNG\s*BÁO|TỜ\s*TRÌNH|CHƯƠNG\s*TRÌNH|KẾT\s*LUẬN|NGHỊ\s*QUYẾT|CHỈ\s*THỊ|HƯỚNG\s*DẪN|PHƯƠNG\s*ÁN))\s*[:：–-]?\s+(.{8,220})$/iu;
    const stop=/^(?:Căn\s+cứ(?:\s|$|[.,;:])|Theo\s+đề\s+nghị(?:\s|$|[.,;:])|Kính\s+gửi(?:\s|$|[.,;:])|Nơi\s+nhận(?:\s|$|[.,;:])|Điều\s+\d+\b|[IVX]{1,5}\s*[.\-–)]\s+|\d{1,2}\s*[.)]\s+(?:Mục|Yêu|Nội|Tổ|Phạm)|PHẦN\s+[IVX]|CHƯƠNG\s+[IVX]|ĐẢNG\s+CỘNG\s+SẢN|CỘNG\s+H[ÒO]A\b|Độc\s+lập(?:\s|$|[.,;:])|(?:ỦY|UỶ)\s+BAN\s+NHÂN\s+DÂN\b|Số\s*[:：]|TRƯỞNG BAN\s+CHỈ\s+ĐẠO)/iu;
    const dateline=/^[\p{L}\s.\-]{2,48},\s*ngày\b/iu;
    // Chỉ tìm tên loại trong vùng mở đầu, không nhận một nhãn ở phần thân văn bản.
    const first=lines.slice(0,Math.min(lines.length,45));
    const ix=first.findIndex((x,i)=>{
      if(!(label.test(x)||prefix.test(x)))return false;
      return !first.slice(0,i).some(y=>/^(?:Căn\s+cứ(?:\s|$|[.,;:])|Kính\s+gửi(?:\s|$|[.,;:])|[IVX]{1,5}\s*[.\-–)]\s+|Điều\s+\d+\b)/iu.test(y));
    });
    if(ix<0)return '';
    const parts=[];
    const heading=first[ix].match(prefix);
    if(heading)parts.push(heading[2]);
    for(let j=ix+1;j<Math.min(first.length,ix+8);j++){
      const v=first[j];
      if(stop.test(v)||dateline.test(v)||label.test(v))break;
      // Không lấy dòng số văn bản, dấu phân cách, thông tin ngày hoặc quốc hiệu.
      if(/^[*\-–—]+$/.test(v))continue;
      if(parts.join(' ').length+v.length>490)break;
      // Tiêu đề thường dài tối đa 5 dòng; phần sau thường bắt đầu thành đoạn văn.
      if(parts.length>=5)break;
      parts.push(v);
    }
    const result=norm(parts.join(' ')).replace(/[;,.:\s]+$/,'');
    return result.length>=8?result.slice(0,480):'';
  }
  function pdfCenterTitleV322(items,pageWidth,pageHeight,headerRow){
    const w=pageWidth||595,h=pageHeight||842;
    const a=(items||[]).filter(it=>it&&it.str&&it.str.trim()&&it.transform).map(it=>({
      t:String(it.str).normalize('NFC').trim(),x:Number(it.transform[4]),
      y:h-Number(it.transform[5]),w:Number(it.width||0),word:it.word
    })).filter(it=>Number.isFinite(it.x)&&Number.isFinite(it.y)&&it.y>=h*(headerRow==null?.10:Math.max(.065,headerRow+.005))&&it.y<=h*.53);
    const rows=[];
    a.sort((u,v)=>u.y-v.y||u.x-v.x).forEach(it=>{
      let r=rows.find(r=>Math.abs(it.y-r.y)<=5);
      if(!r){r={y:it.y,items:[]};rows.push(r);}
      r.items.push(it);
    });
    const lines=rows.sort((u,v)=>u.y-v.y).map(r=>{
      const x0=Math.min(...r.items.map(it=>it.x));
      const x1=Math.max(...r.items.map(it=>it.x+it.w));
      return {text:V4OcrRules.layoutLine(r.items),y:r.y,x0,x1};
    });
    const label=/^(?:BÁO\s*CÁO|KẾ\s*HOẠCH|QUYẾT\s*ĐỊNH|THÔNG\s*BÁO|TỜ\s*TRÌNH|CHƯƠNG\s*TRÌNH|KẾT\s*LUẬN|NGHỊ\s*QUYẾT|CHỈ\s*THỊ|HƯỚNG\s*DẪN|PHƯƠNG\s*ÁN)(?:\s+.{8,170})?$/iu;
    // Một nhãn giữa trang phải đứng gần trục giữa; không tìm trong phần thân.
    const ix=lines.findIndex(r=>r.y<=h*.39&&(label.test(r.text)||V4DocumentRecognition.isTitle(r.text))&&
      Math.abs((r.x0+r.x1)/2-w/2)<w*.27);
    if(ix<0)return '';
    const group=[lines[ix].text];
    let prev=lines[ix].y;
    for(let j=ix+1;j<lines.length&&j<=ix+6;j++){
      const r=lines[j];
      if(r.y-prev>34||r.y-lines[ix].y>122||V4DocumentRecognition.subjectStop.test(r.text))break;
      if(/^(?:Căn\s+cứ(?:\s|$|[.,;:])|Theo\s+đề\s+nghị(?:\s|$|[.,;:])|Kính\s+gửi(?:\s|$|[.,;:])|Điều\s+\d+\b|[IVX]{1,5}\s*[.\-–)]\s+|\d{1,2}[.)]\s+|Nơi\s+nhận(?:\s|$|[.,;:])|ĐẢNG\s+CỘNG(?:\s|$|[.,;:])|CỘNG\s+H[ÒO]A\b)/iu.test(r.text))break;
      // Các dòng tiêu đề kế tiếp thường có lề trái được thu hẹp.
      if(r.x0<w*.095||r.x1>w*.93)break;
      if(Math.abs((r.x0+r.x1)/2-w/2)>w*.34)break;
      if(r.text.length>205)break;
      group.push(r.text);prev=r.y;
      if(group.length>=6)break;
    }
    if(V4DocumentRecognition.isTitle(group[0]))return group.slice(1).join(' ').trim();
    return centerTitleTextV322(group.join('\n'));
  }

  // V3.28: Đọc riêng giấy mời / thư mời, không thay đổi các luồng văn bản đã ổn định.
  // Số và ngày đôi khi là lớp chữ của chữ ký số, đè lên chữ nền trong cùng dòng.
  // V3.29: Nhận diện số/ký hiệu giấy mời từ KHU VỰC chứa nhãn Số.
  // Không phụ thuộc số và ký hiệu có cùng text item hoặc cùng đường cơ sở.
  // Ưu tiên lớp chữ; thiếu số thì trả rỗng, không đoán từ văn bản được viện dẫn.
  function invitationHeaderAtomsV329(items,pageWidth,pageHeight){
    const w=pageWidth||595,h=pageHeight||842;
    const norm=s=>String(s||'').normalize('NFC').replace(/\u00a0/g,' ').replace(/[–—−]/g,'-').trim();
    const a=(items||[]).filter(it=>it&&it.str&&it.transform).map(it=>({
      t:norm(it.str), x:Number(it.transform[4]), y:h-Number(it.transform[5]), width:Number(it.width||0)
    })).filter(z=>z.t&&Number.isFinite(z.x)&&Number.isFinite(z.y)&&z.y>25&&z.y<Math.min(h*.36,330));
    const slash=/\/\s*([\p{L}\d&]+(?:\s*[-]\s*[\p{L}\d&]+){0,8})/iu;
    const party=/(\d{1,7})\s*-\s*([\p{L}\d&]+)\s*\/\s*([\p{L}\d&]+(?:\s*-\s*[\p{L}\d&]+){0,8})/iu;
    const compact=s=>norm(s).replace(/\s*\/\s*/g,'/').replace(/\s*-\s*/g,'-').replace(/\s+/g,'');
    const valid=s=>/^(?:\d{1,7}\/[^\s/]+|\d{1,7}-[^\s/]+\/[^\s/]+)$/u.test(s)&&/[\p{L}]/u.test(s.split('/').slice(1).join('/'));
    const labelRx=/^S\s*ố\s*[:：.]?/iu;
    const titleAtoms=a.filter(z=>/^(?:GIẤY|THƯ)\s*MỜI(?:\s|$)/iu.test(z.t)).sort((x,y)=>x.y-y.y);
    const titleY=titleAtoms.length?titleAtoms[0].y:Math.min(h*.22,190);
    const anchors=a.filter(z=>z.x>=0&&z.x<w*.6&&z.y<titleY-8&&labelRx.test(z.t))
      .sort((x,y)=>x.y-y.y||x.x-y.x);
    let number='',confidence='',debug='Không thấy nhãn Số tại phần đầu';
    for(const anchor of anchors){
      // Gom theo một DẢI Y (thay vì một hàng cố định), phù hợp PDF ký số.
      const near=a.filter(z=>z.x>=0&&z.x<w*.60&&Math.abs(z.y-anchor.y)<=21&&!/\bngày\b.*\b(tháng|năm)\b/iu.test(z.t))
        .sort((x,y)=>x.x-y.x||x.y-y.y);
      const combined=near.map(z=>z.t).join(' ').replace(/\s+/g,' ').trim();
      const inAnchor=anchor.t.replace(labelRx,'').trim();
      const full=[inAnchor,combined];
      for(const candidate of full){
        const match=candidate.match(party);
        if(match){const val=compact(match[1]+'-'+match[2]+'/'+match[3]);if(valid(val)){number=val;confidence='dòng Số, ký hiệu đầy đủ';break;}}
        // Chỉ chấp nhận số đứng trong vùng có nhãn Số (không đọc số dẫn chiếu).
        const normal=candidate.match(/(?:^|\s|[:：])([0-9]{1,7})\s*\/\s*([\p{L}\d&]+(?:\s*-\s*[\p{L}\d&]+){0,8})/iu);
        if(normal){const val=compact(normal[1]+'/'+normal[2]);if(valid(val)){number=val;confidence='dòng Số, ký hiệu đầy đủ';break;}}
      }
      if(number)break;
      // Ghép SỐ + PHẦN KÝ HIỆU có tọa độ gần nhau, có thể ở hai lớp chữ.
      let suf=anchor.t.match(slash);
      if(!suf)for(const z of near){const m=z.t.match(slash);if(m){suf=m;break;}}
      const digits=near.filter(z=>/^\d{1,7}$/.test(z.t)&&Math.abs(z.y-anchor.y)<=21&&
        z.x>=Math.max(0,anchor.x-18)&&z.x<w*.59);
      if(suf && digits.length){
        // Nếu có nhiều số có thể ghép, KHÔNG phỏng đoán.
        const unique=[...new Set(digits.map(z=>z.t))];
        if(unique.length===1){
          const val=compact(unique[0]+'/'+suf[1]);
          if(valid(val)){number=val;confidence='ghép theo vị trí dòng Số';break;}
        }else debug='Nhiều chữ số gần nhãn Số, cần xác minh';
      }else debug='Dòng Số thiếu số hoặc phần ký hiệu trong lớp chữ';
    }
    // Ngày ban hành đọc trong vùng bên phải: giữ lại cơ chế cũ nếu đã đúng.
    let date='';
    const dateAnchors=a.filter(z=>z.x>=w*.38&&z.y<Math.min(h*.3,220)&&/\bngày\b/iu.test(z.t)&&/\btháng\b/iu.test(z.t)&&/\bnăm\b/iu.test(z.t));
    for(const anchor of dateAnchors){
      if(/(?:căn\s*cứ|thực\s*hiện|kế\s*hoạch\s*số)/iu.test(anchor.t))continue;
      const near=a.filter(z=>z.x>=w*.38&&Math.abs(z.y-anchor.y)<=15).sort((x,y)=>x.x-y.x);
      const raw=near.map(z=>z.t).join(' ');
      let m=raw.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/iu);
      if(!m){
        const monthYear=anchor.t.match(/tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/iu);
        const free=near.filter(z=>/^\d{1,2}$/.test(z.t)&&z.x>anchor.x&&z.x<w*.94);
        if(monthYear&&free.length===1)m=[null,free[0].t,monthYear[1],monthYear[2]];
      }
      if(m){const v=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');if(isValidDate(v)){date=v;break;}}
    }
    return {SoKyHieu:number,NgayBanHanh:date,DoTinCay:confidence,ChanDoan:debug};
  }
  // Chỉ dùng khi có nhãn Số và số/ký hiệu đều được đọc từ chính phần ĐẦU văn bản.
  function invitationNumberFromOcrV329(raw){
    const head=String(raw||'').normalize('NFC').replace(/[–—−]/g,'-').split(/\r?\n/).slice(0,13).join(' ');
    const a=head.match(/(?:^|\s)S\s*ố\s*[:：.]?\s*(\d{1,7})\s*\/\s*([\p{L}\d&]+(?:\s*-\s*[\p{L}\d&]+){0,8})/iu);
    if(a)return a[1]+'/'+a[2].replace(/\s*-\s*/g,'-');
    const b=head.match(/(?:^|\s)S\s*ố\s*[:：.]?\s*(\d{1,7})\s*-\s*([\p{L}\d&]+)\s*\/\s*([\p{L}\d&]+(?:\s*-\s*[\p{L}\d&]+){0,8})/iu);
    return b?b[1]+'-'+b[2]+'/'+b[3].replace(/\s*-\s*/g,'-'):'';
  }
  // V3.30: Bộ đọc dự phòng theo vị trí phần đầu; không sửa những ký hiệu đã đọc đúng.
  // Giữ nguồn chứng minh (label 'Số', suffix /GM-..., số cạnh nhãn); không đoán từ thân văn bản.
  function inviteNumberFallbackV330(items,rawLines,w,h){
    const W=w||595,H=h||842;
    const ary=(items||[]).filter(it=>it&&it.str&&it.transform).map(it=>({
      text:String(it.str||'').normalize('NFC').replace(/\u00a0/g,' ').replace(/[–—−]/g,'-').trim(),
      x:Number(it.transform[4]), y:H-Number(it.transform[5])
    })).filter(it=>it.text&&Number.isFinite(it.x)&&Number.isFinite(it.y)&&it.y>24&&it.y<Math.min(H*.37,310));
    const title=ary.filter(it=>/^(GIẤY|THƯ)\s*MỜI\b/iu.test(it.text)).sort((a,b)=>a.y-b.y)[0];
    const stop=title?title.y-7:Math.min(H*.25,205);
    const top=ary.filter(it=>it.y<stop);
    const anchors=top.filter(it=>it.x<W*.55&&/^(?:S\s*ố|SO)\s*[:：]/iu.test(it.text));
    const suffixRx=/\/\s*([\p{L}\p{N}&]+(?:\s*[-]\s*[\p{L}\p{N}&]+){0,8})/iu;
    const normalize=x=>String(x||'').replace(/\s*\/\s*/g,'/').replace(/\s*[-–—]\s*/g,'-').replace(/\s+/g,'');
    const isGood=x=>/^\d{1,7}(?:-[\p{L}\p{N}&]+)?\/[\p{L}\p{N}&]+(?:-[\p{L}\p{N}&]+){0,8}$/u.test(x);
    for(const label of anchors){
      const peers=top.filter(it=>it.x>Math.max(0,label.x-24)&&it.x<W*.53&&Math.abs(it.y-label.y)<=30);
      const suf=(label.text.match(suffixRx)||peers.map(z=>z.text.match(suffixRx)).find(Boolean));
      if(!suf)continue;
      const nums=peers.filter(z=>/^\d{1,7}$/.test(z.text));
      const distinct=[...new Set(nums.map(z=>z.text))];
      if(distinct.length===1){
        const result=normalize(distinct[0]+'/'+suf[1]);
        if(isGood(result))return {number:result,method:'vùng số/ký hiệu (tọa độ)'};
      }
      // Số đã có trong dòng nhãn, dù chữ bị tách khoảng cách.
      const inLabel=label.text.match(/S\s*ố\s*[:：]\s*(\d{1,7})/iu);
      if(inLabel){const v=normalize(inLabel[1]+'/'+suf[1]);if(isGood(v))return {number:v,method:'dòng Số (tọa độ)'};}
    }
    // Dự phòng khi PDF.js tách phần số thành dòng riêng. Không ghép nếu có 2 số cạnh tranh.
    const lines=String(rawLines||'').normalize('NFC').replace(/[–—−]/g,'-').split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
    const cutoff=lines.slice(0,35).findIndex(l=>/^(GIẤY|THƯ)\s*MỜI\b/iu.test(l));
    const head=lines.slice(0,cutoff>=0?cutoff:Math.min(16,lines.length));
    for(let i=0;i<head.length;i++){
      if(!/(?:^|\s)S\s*ố\s*[:：]/iu.test(head[i]))continue;
      const match=head[i].match(suffixRx);
      if(!match)continue;
      const context=head.slice(Math.max(0,i-2),Math.min(head.length,i+3));
      const direct=context.join(' ').match(/(?:^|\s)S\s*ố\s*[:：]\s*(\d{1,7})\s*\/\s*([\p{L}\p{N}&-]+)/iu);
      if(direct){const v=normalize(direct[1]+'/'+direct[2]);if(isGood(v))return {number:v,method:'dòng Số (chữ PDF)'};}
      const stand=context.filter(t=>/^\d{1,7}$/.test(t));
      const unique=[...new Set(stand)];
      // Chỉ nhận số tách dòng khi có ít nhất 3 chữ số; số ngắn dễ nhầm với ngày ban hành.
      if(unique.length===1&&unique[0].length>=3){const v=normalize(unique[0]+'/'+match[1]);if(isGood(v))return {number:v,method:'ghép hai dòng PDF'};}
      // Nếu chữ số dài duy nhất, còn các số khác chỉ là ngày ban hành: chọn có kiểm soát.
      const long=unique.filter(v=>v.length>=3);
      if(long.length===1){const v=normalize(long[0]+'/'+match[1]);if(isGood(v))return {number:v,method:'chữ PDF nhiều dòng'};}
    }
    return {number:'',method:'chưa đủ căn cứ từ vùng Số'};
  }
  function invitationMetaV328(raw,header){
    const lines=String(raw||'').normalize('NFC').split(/\r?\n/)
      .map(x=>x.replace(/[\u00a0\u200b]/g,' ').replace(/\s+/g,' ').trim()).filter(Boolean);
    const start=lines.slice(0,50).findIndex(x=>/^(?:GIẤY\s*MỜI|THƯ\s*MỜI)(?:\s*(?:[:：-]\s*)?.*)?$/iu.test(x));
    if(start<0)return null;
    if(lines.slice(0,start).some(x=>/^(?:Kính\s*gửi|Căn\s*cứ|Thực\s*hiện|Điều\s+\d+)/iu.test(x)))return null;
    const h=header||{},before=lines.slice(0,start);
    let number=h.InviteNumber||h.SoKyHieu||'';
    if(!number){
      // Chỉ xét trước nhan đề; không lấy Kế hoạch/Công văn được viện dẫn ở phần thân.
      const txt=before.join(' ');
      const m=txt.match(/(?:^|\s)S\s*ố\s*[:：]\s*(\d{1,7})\s*\/\s*([\p{L}0-9&]+(?:\s*[-–—]\s*[\p{L}0-9&]+){0,7})/iu);
      if(m)number=(m[1]+'/'+m[2]).replace(/\s+/g,'').replace(/[–—]/g,'-');
    }
    if(!number)number=invitationNumberFromOcrV329(before.join('\n'));
    let date=isValidDate(h.NgayBanHanh||'')?h.NgayBanHanh:(h.InviteDate||'');
    if(!date){
      for(const line of before){
        const m=line.match(/^[^.;]{1,100},\s*ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/iu);
        if(m){let v=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');if(isValidDate(v)){date=v;break;}}
      }
    }
    let agency=String(h.CoQuan||'').trim();
    if(!agency){
      const left=String(h.debugLeft||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
      const top=left.length?left.slice(0,12):before.slice(0,14);
      for(let i=0;i<top.length;i++){
        const x=top[i];
        if(/^(?:SỞ|CHI\s*CỤC|BAN\s+QUẢN\s+LÝ|PHÒNG|TRUNG\s+TÂM|VĂN\s+PHÒNG|BỘ)\s+[\p{L}]/iu.test(x)){agency=x;break;}
        if(/^(?:ỦY|UỶ)\s+BAN\s+NHÂN\s+DÂN\s+(?:XÃ|TỈNH|PHƯỜNG)\s+[\p{L}]/iu.test(x)){agency=x;break;}
      }
    }
    if(!agency)agency=agencyUnifiedV35(raw,h)||'';
    const title=[];
    const same=lines[start].match(/^(?:GIẤY\s*MỜI|THƯ\s*MỜI)\s*(?:[:：-]\s*)?(.{8,})$/iu);
    if(same)title.push(same[1]);
    for(let j=start+1;j<Math.min(start+9,lines.length);j++){
      const x=lines[j];
      if(/^(?:Kính\s*gửi|Trân\s*trọng\s*mời|Thực\s*hiện|Căn\s*cứ|\d+[.)]\s*(?:Thời\s*gian|Nội\s*dung)|Địa\s*điểm|Nơi\s*nhận)/iu.test(x))break;
      if(/^[*\-–—]+$/.test(x))continue;
      if(title.join(' ').length+x.length>480)break;
      title.push(x);
    }
    return {SoKyHieu:number,NgayBanHanh:date,CoQuan:agency,TrichYeu:title.join(' ').replace(/\s+/g,' ').replace(/[;.,:\s]+$/,'').slice(0,480)};
  }
  function invitationTimeV328(raw){
    const lines=String(raw||'').normalize('NFC').split(/\r?\n/)
      .map(x=>x.replace(/[\u00a0\u200b]/g,' ').replace(/[ \t]+/g,' ').trim()).filter(Boolean);
    const kind=lines.slice(0,55).some(x=>/^(?:GIẤY\s*MỜI|THƯ\s*MỜI)(?:\s*(?:[:：-]\s*)?.*)?$/iu.test(x));
    if(!kind)return [];
    const out=[],seen=new Set();
    const inviteTitle=(invitationMetaV328(raw,{})||{}).TrichYeu||'';
    const dateRx=/\bngày\s*(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(20\d{2})\b|\bngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})\b/giu;
    const timeRx=/(?:^|[\s:])([01]?\d|2[0-3])\s*(?:h|giờ)\s*([0-5]?\d)?\s*(?:phút)?[’']?|(?:^|[\s:])([01]?\d|2[0-3]):([0-5]\d)/iu;
    for(let i=0;i<lines.length;i++){
      if(!/^(?:\d+(?:\.\d+)*[.)]?\s*)?(?:[-*]\s*)?(?:Thời\s*gian(?:\s+(?:tổ\s*chức|hội\s*nghị|họp))?|Thời\s*điểm|Bắt\s*đầu|Giờ\s*khai\s*mạc)\s*[:：]/iu.test(lines[i]))continue;
      const sample=[lines[i]];
      if(!/\bngày\s*\d{1,2}/iu.test(lines[i])){
        if(lines[i+1]&&!/^(?:\d+(?:\.\d+)*[.)]?\s*)?(?:Thời\s*gian|Địa\s*điểm|Thành\s*phần|Nội\s*dung|Kính\s*gửi)\s*[:：]/iu.test(lines[i+1]))sample.push(lines[i+1]);
      }
      const clause=sample.join(' ');
      let m;dateRx.lastIndex=0;
      while((m=dateRx.exec(clause))){
        const iso=m[3]?(m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0')):(m[6]+'-'+m[5].padStart(2,'0')+'-'+m[4].padStart(2,'0'));
        if(!isValidDate(iso)||seen.has(iso+'|'+i))continue;
        seen.add(iso+'|'+i);
        const tim=clause.match(timeRx);
        const hours=tim?Number(tim[1]||tim[3]):null;
        const minutes=tim?Number(tim[2]||tim[4]||0):null;
        const clock=tim?String(hours).padStart(2,'0')+':'+String(minutes).padStart(2,'0'):'';
        out.push({TenMoc:'Tham dự: '+(inviteTitle?inviteTitle.slice(0,145):'cuộc họp theo giấy mời')+(clock?' (lúc '+clock+')':'')+' – cần xác nhận',
          NgayHan:iso, GioBatDau:clock, CanCu:clause.slice(0,1100),Nguon:'GIAY_MOI',LoaiMoc:'LICH_MOI'});
        if(out.length>=10)return out;
      }
    }
    return out;
  }
  function unifiedMetaV314(raw,header){
    const h=header||{};
    const invite=invitationMetaV328(raw,h);
    if(invite)return invite;
    const centered=String(h.TrichYeuCenter||'').trim()||centerTitleTextV322(raw);
    const typedHeadingPresent=String(raw||'').split(/\r?\n/).slice(0,45).some(x=>
      /^(?:BÁO\s*CÁO|KẾ\s*HOẠCH|QUYẾT\s*ĐỊNH|THÔNG\s*BÁO|TỜ\s*TRÌNH|CHƯƠNG\s*TRÌNH|KẾT\s*LUẬN|NGHỊ\s*QUYẾT|CHỈ\s*THỊ)(?:\s|$)/iu.test(x.trim()));
    const party=orgMetaV321(raw,header);
    if(party){
      // Nhận dạng cơ quan/số vẫn dùng V3.21; trích yếu tiêu đề giữa trang ưu tiên V3.22.
      if(centered)party.TrichYeu=centered;
      else if(typedHeadingPresent && /^(?:Căn\s+cứ|Kính\s+gửi|Theo\s+đề\s+nghị)/iu.test(party.TrichYeu||''))party.TrichYeu='';
      return party;
    }
    const base=unifiedMetaV35(raw,header);
    const kind=typedMetaV314(raw,header);
    // V3.22: loại trường hợp bộ nhận diện cũ lấy nhầm lời mở đầu Căn cứ...
    const fallbackTitle=h.TrichYeu||kind.TrichYeu||base.TrichYeu||'';
    const unsafeFallback=typedHeadingPresent&&/^(?:Căn\s+cứ|Kính\s+gửi|Theo\s+đề\s+nghị)/iu.test(fallbackTitle);
    // V3.15: ưu tiên dữ liệu đọc ở vị trí tiêu đề trang 1, không lấy số/ngày viện dẫn.
    // Tiêu đề kế hoạch có thể dài nhiều dòng; chỉ lấy từ khối KẾ HOẠCH đến Căn cứ.
    return {SoKyHieu:h.SoKyHieu||kind.SoKyHieu||base.SoKyHieu,
      NgayBanHanh:(isValidDate(h.NgayBanHanh||'')?h.NgayBanHanh:'')||kind.NgayBanHanh||base.NgayBanHanh,
      CoQuan:h.CoQuan||kind.CoQuan||base.CoQuan,
      TrichYeu:centered||(unsafeFallback?'':fallbackTitle)};
  }

  // V4.04: geometry-aware government correspondence; strict case-sensitive suffix.
  function officialNumber404(text){
    const t=String(text||'').normalize('NFC');
    const m=t.match(/(?:^|\s)[Ss][ốỐ](?:\s*[:：.]\s*|\s+)(\d{1,7}\s*[-–]\s*[\p{Lu}\d]{1,15}\s*\/\s*[\p{Lu}\d]{1,15}(?:\s*[-–]\s*[\p{Lu}\d]{1,15})*|\d{1,7}\s*\/\s*(?:\d{4}\s*\/\s*)?[\p{Lu}\d]{1,15}(?:\s*[-–]\s*[\p{Lu}\d]{1,15})*)(?![\p{L}\d])/u);
    return m?m[1].replace(/\s+/g,'').replace(/–/g,'-'):'';
  }
  function officialHeader404(items,W,H){
    const a=items.filter(i=>i.str&&i.str.trim()&&i.transform).map(i=>({t:i.str.trim().normalize('NFC'),x:i.transform[4],y:H-i.transform[5],w:i.width||0}));
    const label=a.find(i=>i.y<H*.28&&i.x<W*.5&&/^[Ss][ốỐ]\s*[:：]/u.test(i.t));
    if(!label)return null;
    const same=a.filter(i=>Math.abs(i.y-label.y)<=4.5&&i.x<W*.49);
    let number=officialNumber404(label.t);
    if(!number){
      const suffix=label.t.match(/\/\s*[\p{Lu}\d]{1,15}(?:\s*[-–]\s*[\p{Lu}\d]{1,15})*(?![\p{L}\d])/u);
      const digits=same.filter(i=>/^\d{1,7}$/.test(i.t)&&i.x>=label.x&&i.x<label.x+label.w);
      if(suffix&&digits.length===1)number=officialNumber404('Số: '+digits[0].t+suffix[0]);
      else number=officialNumber404(same.slice().sort((a,b)=>a.x-b.x).map(i=>i.t).join(' '));
    }
    const dr=a.find(i=>i.x>=W*.45&&Math.abs(i.y-label.y)<12&&/ngày.*tháng.*năm/iu.test(i.t));
    let date='';
    if(dr){let m=dr.t.match(/ngày\s*(\d{1,2})?\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/iu);
      if(m){let d=m[1];if(!d){const ds=a.filter(i=>/^\d{1,2}$/.test(i.t)&&i.x>dr.x&&i.x<dr.x+dr.w&&Math.abs(i.y-dr.y)<=5);if(ds.length===1)d=ds[0].t;}
      if(d){let v=m[3]+'-'+m[2].padStart(2,'0')+'-'+d.padStart(2,'0');if(isValidDate(v))date=v;}}
    }
    const top=a.filter(i=>i.x<W*.45&&i.y<label.y-8&&i.y>H*.025).sort((a,b)=>a.y-b.y);
    const parent=top.find(i=>/^(?:UBND|ỦY BAN NHÂN DÂN|UỶ BAN NHÂN DÂN)\s+(?:TỈNH|THÀNH PHỐ)\s+/iu.test(i.t));
    const child=top.find(i=>/^(?:SỞ|PHÒNG|BAN|TRUNG TÂM)\s+/u.test(i.t));
    let agency=child?child.t:parent?parent.t:'';
    if(child&&parent&&/^SỞ\s/u.test(child.t)){const locality=parent.t.match(/(?:TỈNH|THÀNH PHỐ)\s+(.+)$/u);if(locality)agency+=' '+(parent.t.includes('THÀNH PHỐ')?'thành phố ':'tỉnh ')+locality[1];}
    const start=a.find(i=>i.x<W*.48&&i.y>label.y&&i.y<label.y+65&&/^(?:V\s*\/\s*v|Về việc)\s/iu.test(i.t));
    let title='';
    if(start){const stop=a.filter(i=>i.y>start.y&&/^(?:Kính gửi|Căn cứ|Nơi nhận)\s*[:：]?/iu.test(i.t)).sort((a,b)=>a.y-b.y)[0];
      const pool=a.filter(i=>i.y>=start.y-2&&i.y<(stop?stop.y-3:start.y+90)&&i.x<W*.48&&i.x+i.w<W*.62).sort((a,b)=>a.y-b.y||a.x-b.x);
      const rows=[];for(const i of pool){let row=rows[rows.length-1];if(!row||Math.abs(row.y-i.y)>3){row={y:i.y,t:[]};rows.push(row);}row.t.push(i.t);}
      const out=[];for(const row of rows){if(out.length&&row.y-out[out.length-1].y>25)break;out.push(row);}
      title=out.map(r=>r.t.join(' ')).join(' ').replace(/^(?:V\s*\/\s*v|Về việc)\s*/iu,'').replace(/\s+/g,' ').trim();
    }
    return {SoKyHieu:number,NgayBanHanh:date,CoQuan:agency,TrichYeu:title,official:true};
  }
  // V4.05: one authoritative metadata pipeline. Never compact prose into a reference.
  const strictNumber405=V4DocumentRecognition.number;
  const date405=V4DocumentRecognition.issueDate;
  function unique405(xs){const a=[...new Set(xs.filter(Boolean))];return a.length===1?a[0]:'';}
  function issuerLayoutBlock(rows,W,H,bottom){
    const fold=value=>value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gu,'d');
    const official=/^(?:conghoaxahoichunghiavietnam|dangcongsanvietnam|doclaptudohanhphuc)/u;
    const role=/^(?:uy ban|ubnd|bo |so |phong |cong an|bo chi huy|ban |dang bo|dang uy|chi bo|(?:tinh|huyen|thanh) uy|truong |hoc vien|vien |benh vien|trung tam|lien doan|hoi |doan |mat tran|quoc hoi|chinh phu)(?:\b|$)/u;
    const bare=/^(?:uy ban nhan dan|ubnd|cong an|dang uy|dang bo|uy ban mat tran to quoc|truong|so|phong|trung tam)$/u;
    const locality=/^(?:tinh|thanh pho|quan|huyen|xa|phuong|dac khu)\s/u;
    const stop=/^(?:co quan (?:thuong truc|tham muu|giup viec)\s*$|so\s*[:：]|v\s*\/\s*v\b|ve viec\b|kinh gui\b|can cu\b|noi nhan\b|(?:\p{L}[\p{L} ]+?,\s*)?ngay\s*\d)/u;
    const candidates=rows.filter(row=>row.y<bottom).map(row=>{
      const atoms=row.a.slice().sort((a,b)=>a.x-b.x);
      const start=atoms.findIndex((_,index)=>official.test(fold(sourceLayoutLine(atoms.slice(index))).replace(/[^a-z]/gu,'')));
      return {y:row.y,atoms,start};
    });
    const anchors=candidates.filter(row=>row.start>=0);
    if(!anchors.length)return null;
    // The actual start of the opposite block is the boundary. On a shared
    // baseline use that row's anchor, so an extra-wide left row is not cut.
    const right=Math.min(...anchors.map(row=>row.atoms[row.start].x));
    const lines=[];
    for(const row of candidates){
      const group=row.start>=0?row.atoms.slice(0,row.start):row.atoms.filter(a=>a.x<right&&a.x+a.w<=right+2);
      if(!group.length)continue;
      const text=sourceLayoutLine(group).trim(),flat=fold(text);
      if(stop.test(flat)||V4DocumentRecognition.isTitle(text))break;
      if(!/\p{L}/u.test(text))continue;
      const x=group[0].x,end=Math.max(...group.map(a=>a.x+a.w));
      lines.push({text,flat,y:row.y,x,end});
    }
    if(!lines.length)return null;
    const first=lines.findIndex(line=>role.test(line.flat));
    // A strongly located centered uppercase block is also usable for an
    // unfamiliar organization, provided it is opposite a national heading.
    let start=first>=0?first:0;
    if(first<0&&!lines.every(line=>line.text===line.text.toLocaleUpperCase('vi')))return null;
    const aligned=(a,b)=>{
      const overlap=Math.min(a.end,b.end)-Math.max(a.x,b.x);
      return b.y-a.y<=Math.min(31,H*.044)&&
        (overlap>Math.min(a.end-a.x,b.end-b.x)*.45||Math.abs(a.x-b.x)<W*.025);
    };
    let selected=[lines[start]];
    for(const row of lines.slice(start+1)){
      const last=selected.at(-1);
      if(!aligned(last,row))break;
      if(role.test(row.flat)&&!/^mat tran to quoc\b/u.test(row.flat)){
        selected=[row];
        continue;
      }
      if(!locality.test(row.flat)&&row.text!==row.text.toLocaleUpperCase('vi')&&
         last.text===last.text.toLocaleUpperCase('vi'))break;
      selected.push(row);
    }
    const value=selected.map(line=>line.text).join(' ');
    return {value,raw:selected.map(line=>line.text).join('\n'),context:lines.map(line=>line.text),
      needsOcr:bare.test(fold(value)),bounds:[Math.max(0,Math.min(...lines.map(l=>l.x))-W*.045),
        Math.max(0,Math.min(...lines.map(l=>l.y))-H*.028),right,bottom-H*.014]};
  }

  function header405(items,W,H){
    const a=items.filter(i=>i.str&&i.str.trim()&&i.transform).map(i=>({t:i.str.normalize('NFC').trim(),x:i.transform[4],y:H-i.transform[5],w:i.width||0,word:i.word})).filter(i=>i.y>H*.02&&i.y<H*.40);
    const rows=[];for(const p of a.slice().sort((x,y)=>x.y-y.y||x.x-y.x)){let r=rows.find(r=>Math.abs(r.y-p.y)<=3);if(!r){r={y:p.y,a:[]};rows.push(r);}r.a.push(p);}
    const join=V4OcrRules.layoutLine;
    const left=rows.map(r=>({y:r.y,t:join(r.a.filter(p=>p.x<W*.48&&p.x+p.w<W*.58))})).filter(r=>r.t);
    const right=rows.map(r=>({y:r.y,t:join(r.a.filter(p=>p.x>=W*.43))})).filter(r=>r.t);
    const labels=a.filter(p=>/^[Ss][ốỐôÔ](?:\s*[:：.]|\s|$)/u.test(p.t)&&p.x<W*.5&&p.y<H*.25);
    let nums=[],dates=[],ny=null;
    const startBoundary=rows.find(r=>/^(?:V\s*\/\s*v|Về việc|Kính gửi|Căn cứ|KẾ HOẠCH|BÁO CÁO|QUYẾT ĐỊNH|GIẤY MỜI|THƯ MỜI|THÔNG BÁO|TỜ TRÌNH|NGHỊ QUYẾT|CHỈ THỊ|KẾT LUẬN|CHƯƠNG TRÌNH)(?:\s|$|:)/iu.test(join(r.a)));
    const boundary=startBoundary?startBoundary.y:H*.25;
    for(const p of labels.filter(p=>p.y<boundary)){ny=p.y;const near=a.filter(q=>Math.abs(q.y-p.y)<=6&&q.x<W*.48&&q.x+q.w<W*.59);nums.push(strictNumber405(p.t.replace(/^sô(?=\s*[:：])/iu,'Số')));
      // A signed number can be rendered inside a blank in the label text object.
      const suffix=p.t.match(/^[Ss][ốỐ]\s*[:：.]?\s*((?:[-–]\s*[\p{Lu}\d]{1,16}\s*)?\/\s*[\p{Lu}][\p{Lu}\d]{0,15}(?:\s*[-–]\s*[\p{Lu}\d]{1,16}){0,5})\s*$/u);
      if(suffix){const ds=near.filter(q=>/^\d{1,7}$/.test(q.t)&&q.x>=p.x&&q.x+q.w<=p.x+p.w+3);if(ds.length===1)nums.push(strictNumber405('Số: '+ds[0].t+suffix[1]));}
      nums.push(strictNumber405(join(near).replace(/^sô(?=\s*[:：])/iu,'Số')));
      const tail=near.filter(q=>q.x>=p.x-2&&q!==p).sort((x,y)=>x.x-y.x);
      const rawTail=join(tail);
      if(/^Số\s*[:：.]?$/iu.test(p.t)&&rawTail)nums.push(strictNumber405('Số: '+rawTail));
    }
    if(ny===null){const r=left.find(r=>/^[Ss][ốỐ](?:\s*[:：.]|\s)/u.test(r.t));if(r&&r.y<boundary){ny=r.y;nums.push(strictNumber405(r.t));}}
    for(const p of a.filter(p=>p.x>=W*.42&&p.y<H*.25&&/ngày.*tháng.*năm/iu.test(p.t))){if(p.y>=boundary||(ny!==null&&Math.abs(p.y-ny)>22))continue;dates.push(date405(p.t));const m=p.t.match(/ngày\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/iu);if(m){const ds=a.filter(q=>/^\d{1,2}$/.test(q.t)&&q.x>p.x&&q.x+q.w<=p.x+p.w+3&&Math.abs(q.y-p.y)<=7);if(ds.length===1)dates.push(date405('ngày '+ds[0].t+' tháng '+m[1]+' năm '+m[2]));}}
    for(const r of right){if(r.y<boundary&&(ny===null||Math.abs(r.y-ny)<=22))dates.push(date405(r.t));}
    const explicitLabel=rows.find(row=>row.a.some(atom=>/^so\s*[:：]/iu.test(atom.t)&&atom.y<H*.25));
    const issuerBottom=ny===null?(explicitLabel?explicitLabel.y-4:Math.min(boundary,H*.20)):ny-4;
    const block=issuerLayoutBlock(rows,W,H,issuerBottom);
    const pre=left.filter(r=>r.y<(ny===null?Math.min(boundary,H*.16):ny-5));
    const issuerLines=pre.map((row,i)=>{
      const next=pre[i+1];
      const motto=right.some(r=>r.y===row.y&&/^CỘNG HÒA XÃ HỘI/u.test(r.t));
      const text=motto?row.t.replace(/\s+CỘNG(?:\s+HÒA.*)?$/u,''):row.t;
      return /^(?:ỦY BAN NHÂN DÂN|UỶ BAN NHÂN DÂN|CÔNG AN|ĐẢNG ỦY)$/u.test(text)&&
        next&&next.y-row.y<24&&/^(?:TỈNH|THÀNH PHỐ|QUẬN|HUYỆN|XÃ|PHƯỜNG|ĐẶC KHU)\s/u.test(next.t)
        ?text+' '+next.t:text;
    });
    const parent=issuerLines.find(t=>/^(?:UBND|ỦY BAN NHÂN DÂN|UỶ BAN NHÂN DÂN)\s+(?:TỈNH|THÀNH PHỐ)\s+/u.test(t));
    let agency=V4DocumentRecognition.issuerFromHeader(issuerLines);
    const committee=issuerLines.find(t=>/^BCĐ\s*CẢI CÁCH HÀNH CHÍNH$/u.test(t));
    if(committee&&agency)agency+=' – '+committee.replace(/^BCĐ\s*/u,'BCĐ ');
    if(parent&&/^SỞ\s/u.test(agency)){const loc=parent.match(/(TỈNH|THÀNH PHỐ)\s+(.+)$/u);if(loc)agency+=' '+loc[1].toLowerCase()+' '+loc[2];}
    if(block&&!items.some(item=>item.word)){
      const norm=value=>value.normalize('NFD').replace(/\p{M}/gu,'').replace(/\s+/gu,' ').toLowerCase();
      const original=norm(block.value), prior=norm(agency);
      // Preserve qualified relationships the legacy layer already supports,
      // but only recompute locality from the independently isolated parent.
      if(!prior.startsWith(original+' ')||!/(?:\btinh\b|\bthanh pho\b| – )/u.test(prior.slice(original.length))){
        agency=block.value;
      }else{
        const parent=block.context.find(line=>/^(?:UBND|ỦY BAN NHÂN DÂN|UỶ BAN NHÂN DÂN)\s+(?:TỈNH|THÀNH PHỐ)\s+/u.test(line));
        const place=parent?.match(/(TỈNH|THÀNH PHỐ)\s+(.+)$/u);
        if(place&&/^SỞ\s/u.test(block.value))agency=block.value+' '+place[1].toLowerCase()+' '+place[2];
        else if(!prior.includes(' – '))agency=block.value;
      }
    }
    const start=left.findIndex(r=>/^(?:V\s*\/\s*v|Về việc)\s/iu.test(r.t)&&(ny===null||r.y>ny));let title='';
    if(start>=0){const out=[];for(let i=start;i<left.length&&i<start+8;i++){const r=left[i];if(i>start&&(r.y-left[i-1].y>23||/^(?:Kính gửi|Căn cứ|Nơi nhận|Điều\s+1|Ngày\s+\d)/iu.test(r.t)))break;out.push(r.t);}title=out.join(' ').replace(/^(?:V\s*\/\s*v|Về việc)\s*/iu,'').trim();}
    const contested=['SoKyHieu','NgayBanHanh'].filter((_,i)=>new Set((i===0?nums:dates).filter(Boolean)).size>1);
    return {SoKyHieu:unique405(nums),NgayBanHanh:unique405(dates),CoQuan:agency,TrichYeu:title,debugLeft:left.map(r=>r.t).join('\n'),debugRight:right.map(r=>r.t).join('\n'),geometry405:true,issuerBlock:block?{...block,fromOcr:items.some(item=>item.word)}:null,contested,headerRow:ny===null?null:ny/H};
  }
  function textHeader405(raw){
    const lines=V4OcrRules.normalizeText(raw).split(/\r?\n/).map(s=>s.trim()).filter(Boolean).slice(0,35);
    const stop=lines.findIndex(s=>/^(?:Kính gửi|Căn cứ|Nơi nhận|Điều\s+1|Theo đề nghị|Thực hiện)/iu.test(s));
    const head=stop<0?lines:lines.slice(0,stop);
    const titleAt=head.findIndex(s=>/^(?:V\s*\/\s*v|Về việc|KẾ HOẠCH|BÁO CÁO|QUYẾT ĐỊNH|THÔNG BÁO|TỜ TRÌNH|GIẤY MỜI|THƯ MỜI|NGHỊ QUYẾT|CHỈ THỊ|KẾT LUẬN|CHƯƠNG TRÌNH)(?:\s|$|:)/iu.test(s));
    const top=(titleAt<0?head:head.slice(0,titleAt)).slice(0,18);
    const number=unique405(top.map(strictNumber405));
    const dates=top.map(date405);
    return {SoKyHieu:number,NgayBanHanh:unique405(dates),CoQuan:V4OcrRules.issuer(top),TrichYeu:extractSummary(head)||extractTypedTitleV313(head.join('\n'))||''};
  }
  function ocrHeader405(result,viewport){
    const W=viewport.width,H=viewport.height,scale=595/W;
    const lines=result.lines||result.blocks?.flatMap(b=>b.paragraphs.flatMap(p=>p.lines))||[];
    const words=(lines.length?lines.flatMap(line=>line.words.map(word=>({...word,row:line.bbox.y1}))):result.words||[])
      .filter(w=>w.bbox&&w.text&&w.confidence>=40);
    if(!words.length)return null;
    const a=words.map(w=>({str:w.text,word:true,transform:[1,0,0,1,w.bbox.x0*scale,(H-(w.row??w.bbox.y1))*scale],width:(w.bbox.x1-w.bbox.x0)*scale}));
    const h=header405(a,W*scale,H*scale);
    h.TrichYeuCenter=pdfCenterTitleV322(a,W*scale,H*scale,h.headerRow);
    for(const field of ['TrichYeu','TrichYeuCenter']){
      if(h[field])h[field]=h[field]
        .replace(/Nghị định sô (?=\d+\/)/gu,'Nghị định số ')
        .replace(/sửa đôi, bô sung/gu,'sửa đổi, bổ sung')
        .replace(/tr[ií][êé]n khai thực hiện/gu,'triển khai thực hiện')
        .replace(/Kê hoạch thực hiện/gu,'Kế hoạch thực hiện')
        .replace(/Quyêt định số (?=\d+\/)/gu,'Quyết định số ');
    }
    return h;
  }
  function mergeOcr405(h,ocr){
    if(!ocr)return h;
    if(!h||!h.geometry405)return ocr;
    // Keep independent conflicts explicit when a second header reading was necessary.
    const out={...h,origins:{...h.origins},contested:[...new Set([...(h.contested||[]),...(ocr.contested||[])])],unverified:[...new Set([...(h.unverified||[]),...(ocr.unverified||[])])]};
    for(const k of ['SoKyHieu','NgayBanHanh','CoQuan','TrichYeu','TrichYeuCenter']){
      const field=k==='TrichYeuCenter'?'TrichYeu':k;
      if(['SoKyHieu','NgayBanHanh'].includes(field) && out[k] && ocr[k] && out[k]!==ocr[k]){
        out.contested.push(field);
        out[k]='';
        continue;
      }
      if(out.contested.includes(field)){out[k]='';continue;}
      if(!out[k]&&!out.contested.includes(field)&&ocr[k]){
        out[k]=ocr[k];
        if(field!=='TrichYeu'||k==='TrichYeuCenter'||!out.TrichYeuCenter)out.origins[field]='ocr-header';
      }
    }
    if(out.CoQuan)out.CoQuan=V4DocumentRecognition.repairIssuerLabels(out.CoQuan);
    if(!out.debugLeft)out.debugLeft=ocr.debugLeft;if(!out.debugRight)out.debugRight=ocr.debugRight;return out;
  }

  const metadataFields={SoKyHieu:'dSo',NgayBanHanh:'dNgay',CoQuan:'dCoQuan',TrichYeu:'dTrich'};
  function fillMetadata(result){
    const filled=app.ocrFilled;
    for(const [key,id] of Object.entries(metadataFields)){
      const field=$('#'+id);
      if(app.ocrEdited.has(id)||(field.value&&field.value!==filled[id]))continue;
      const value=result[key]||'';
      field.value=id==='dNgay'?toDisplayDateVN(value):value;
      filled[id]=field.value;
      field.title=result.records?.[key]?.evidence.candidates.join(' | ')||'';
    }
  }
  function applyUnifiedMetadata(){
    const text=$('#dText').value||'';
    if(!text.trim()){note('Chưa có nội dung chữ để nhận diện.',true);return;}
    const fromImport=text===app.ocrFullText?.slice(0,22000);
    fillMetadata(V4DocumentRecognition.sourceMetadata(fromImport?(app.pdfPages?.[0]||text):text,fromImport?app.pdfHeader:null));
    parseSuggestions();
  }
  function parseSuggestions(){
    const visible=$('#dText').value||'';
    const text=app.ocrFullText&&visible===app.ocrFullText.slice(0,22000)?app.ocrFullText:visible;
    const pages=app.pdfPages && text===app.ocrFullText ? app.pdfPages : null;
    const recognition=V4DocumentRecognition.analyze(pages||[text],!!pages);
    const suggestions=recognition.deadlines;
    const isPlan=/(?:\/KH[-–]|(?:^|\n)\s*KẾ\s*HOẠCH\s*(?:\n|$))/iu.test((($('#dSo')||{}).value||'')+'\n'+text.slice(0,1800));
    const planTime=isPlan?extractPlanTimeCandidatesV313(text):{dates:[],periods:[]};
    const inviteTime=invitationTimeV328(text);
    const issues=[];
    if(!$('#dSo').value)issues.push('số, ký hiệu');
    if(!$('#dNgay').value)issues.push('ngày ban hành');
    if(!$('#dCoQuan').value)issues.push('cơ quan ban hành');
    if(!$('#dTrich').value)issues.push('trích yếu');
    let html='<div class="note" style="margin-top:10px">'+(issues.length?'Cần kiểm tra theo bản gốc: '+esc(issues.join(', '))+'.':'Thông tin nhận diện cần được kiểm tra trước khi lưu.')+'</div>';
    if(app.pdfHeader){
      const h=app.pdfHeader;
      if(h.contested?.includes('SoKyHieu')&&!$('#dSo').value){
        html+='<div class="note warning">Chưa đủ căn cứ để điền số, ký hiệu. Đối chiếu trực tiếp với tài liệu gốc.</div>';
      }
      html+='<details style="margin-top:10px"><summary style="cursor:pointer;color:#376475">Kiểm tra dữ liệu tiêu đề PDF đã đọc (khi nhận diện còn sai)</summary><pre style="white-space:pre-wrap;max-height:230px;overflow:auto;font-size:11px;background:#f6fafb;padding:10px">'+
        esc('[Cột trái]\n'+(h.debugLeft||'')+'\n\n[Cột phải]\n'+(h.debugRight||'')+(h.SigDiagnosticV331?'\n\n'+h.SigDiagnosticV331:''))+'</pre></details>';
    }
    if(recognition.hints.length){
      html+='<details><summary>Mốc cần đối chiếu thêm</summary>'+recognition.hints.map(x=>'<p>'+esc((x.page?'Trang '+x.page+' · ':'')+x.evidence)+'</p>').join('')+'</details>';
    }
    if(!suggestions.length&&!planTime.dates.length&&!planTime.periods.length&&!inviteTime.length){$('#suggestions').innerHTML=html+'<div class="note warning" style="margin-top:10px">Chưa tìm thấy hạn hoặc mốc hoạt động rõ ràng. Các khoảng thời gian không có ngày cụ thể cần được xác nhận trước khi tạo mốc.</div>';return;}
    const allSuggestions=suggestions.concat(planTime.dates,inviteTime);
    if(suggestions.length){
      html+='<div class="sectionline">Hạn xử lý nêu rõ trong văn bản – cần xác nhận</div>';
      suggestions.forEach(function(x,i){html+='<div class="candidate"><label><input type="checkbox" class="suggestion" data-idx="'+i+'"> <strong>'+vnDate(x.NgayHan)+'</strong> '+(x.before?'(trước ngày này; cân nhắc đặt hạn sớm hơn)':'(hạn xử lý)')+(x.scope?' — '+esc(x.scope):'')+(x.task?' · '+esc(x.task):'')+'</label><p>'+esc(x.CanCu)+'</p></div>';});
    }
    if(planTime.dates.length){
      html+='<div class="sectionline">Mốc tổ chức hoạt động trong kế hoạch – không mặc nhiên là hạn xử lý</div>';
      planTime.dates.forEach(function(x,i){html+='<div class="candidate"><label><input type="checkbox" class="suggestion" data-idx="'+(suggestions.length+i)+'"> <strong>'+vnDate(x.NgayHan)+'</strong> ('+esc(x.TenMoc)+')</label><p>'+esc(x.CanCu)+'</p></div>';});
    }
    if(inviteTime.length){
      html+='<div class="sectionline">Thời gian được mời tham dự – không phải hạn hoàn thành công việc</div>';
      inviteTime.forEach(function(x,i){
        const idx=suggestions.length+planTime.dates.length+i;
        html+='<div class="candidate"><label><input type="checkbox" class="suggestion" data-idx="'+idx+'"> <strong>'+vnDate(x.NgayHan)+'</strong>'+
          (x.GioBatDau?' lúc <strong>'+esc(x.GioBatDau)+'</strong>':'')+
          ' (lịch mời, cần xác nhận)</label><p>'+esc(x.CanCu)+'</p></div>';
      });
      html+='<div class="note warning">Đây là thời điểm họp, không phải hạn nộp báo cáo. Nếu chọn đưa vào Mốc hạn, hệ thống chỉ theo dõi theo ngày; giờ mời được giữ trong tên mốc. Anh cũng có thể nhập vào Lịch công tác để nhắc theo giờ.</div>';
    }
    if(planTime.periods.length){
      html+='<div class="sectionline">Thời gian theo tháng/quý – chưa có ngày cụ thể</div><div class="note warning">Các mục bên dưới chỉ để theo dõi. Anh cần xác định ngày thực tế theo phân công trước khi thêm mốc hạn; chương trình không tự đặt ngày.</div>';
      planTime.periods.forEach(function(x){html+='<div class="candidate"><b>'+esc(x.KyHan)+'</b><p>'+esc(x.CanCu)+'</p></div>';});
    }
    if(allSuggestions.length)html+='<button type="button" class="btn secondary tiny" id="pickSuggestions">Thêm các mốc đã chọn</button>';
    $('#suggestions').innerHTML=html;
    const pick=$('#pickSuggestions');
    if(pick)pick.onclick=function(){
      readDueEditors();let count=0;
      document.querySelectorAll('.suggestion:checked').forEach(function(el){
        const d=allSuggestions[Number(el.dataset.idx)];
        if(!d)return;
        if(app.selectedDues.length>=20)return;
        if(!app.selectedDues.some(x=>x.NgayHan===d.NgayHan && x.CanCu===d.CanCu)){app.selectedDues.push({TenMoc:d.TenMoc,NgayHan:d.NgayHan,CanCu:d.CanCu});count++;}
      });
      renderDueEditors();note('Đã thêm '+count+' mốc. Hãy xác minh nhiệm vụ, loại mốc và người phụ trách trước khi lưu.');
    };
  }
  function sourceLayoutLine(atoms){
    let text='', right=null;
    for(const atom of atoms){
      const gap=right===null?0:atom.x-right;
      if(text&&!/\s$/u.test(text)&&!/^\s/u.test(atom.t)&&gap>1.2)text+=' ';
      text+=atom.t;
      right=atom.x+atom.w;
    }
    return text;
  }

  function pdfSourceHeader(atoms, W, H, signature){
    const runs=atoms.filter(atom=>atom.str?.trim()).map(atom=>({
      t:atom.str,x:atom.transform[4],y:atom.transform[5],w:atom.width||0
    })).filter(atom=>atom.y>H*.68);
    const left=runs.filter(atom=>atom.x<W*.47);
    const numberRows=left.filter(atom=>/^\s*S[ \t]*[ốo]\s*[:：]/iu.test(atom.t));
    const additions=[], conflicts=[];
    for(const label of numberRows){
      const row=left.filter(atom=>Math.abs(atom.y-label.y)<2.5&&atom.x>=label.x).sort((a,b)=>a.x-b.x);
      const gap=row[1];
      if(!gap||!/^[\s/\-–]/u.test(gap.t)||/\d/u.test(label.t))continue;
      const digits=(signature?.candidates||[]).filter(candidate=>{
        if(!/^\d{1,7}$/u.test(candidate.value)||!candidate.rect)return false;
        const [x0,y0,x1,y1]=candidate.rect;
        return x0>=label.x+label.w-2&&x1<=gap.x+2&&label.y>=y0-3&&label.y<=y1+3;
      });
      if(new Set(digits.map(candidate=>candidate.value)).size>1)conflicts.push('SoKyHieu');
      else if(digits.length===1){
        const [x0,,x1]=digits[0].rect;
        additions.push({t:digits[0].value,x:x0,y:label.y,w:x1-x0});
      }
    }
    const all=runs.concat(additions);
    const leftText=pdfPageToLines(all.filter(atom=>atom.x<W*.47).map(atom=>({
      str:atom.t,transform:[1,0,0,1,atom.x,atom.y],width:atom.w
    })),true);
    const rightText=pdfPageToLines(all.filter(atom=>atom.x>=W*.47).map(atom=>({
      str:atom.t,transform:[1,0,0,1,atom.x,atom.y],width:atom.w
    })),true);
    const a=V4DocumentRecognition.sourceHeader(leftText);
    const b=V4DocumentRecognition.sourceHeader(rightText);
    a.NgayBanHanh.push(...b.NgayBanHanh);
    const heading=left.find(atom=>/^\s*(?:V\s*\/\s*v|Về việc)\s+/iu.test(atom.t));
    if(heading){
      const lines=leftText.split('\n');
      const start=lines.findIndex(line=>/^\s*(?:V\s*\/\s*v|Về việc)\s+/iu.test(line));
      const parts=[];
      for(const line of lines.slice(start+1,start+3)){
        if(!line.trim()||V4DocumentRecognition.subjectStop.test(line)||V4DocumentRecognition.isTitle(line))break;
        parts.push(line.trim());
      }
      const candidate=[lines[start].replace(/^\s*(?:V\s*\/\s*v|Về việc)\s+/iu,''),...parts].join(' ');
      // Geometry already determines the end of the summary. Keep original characters only when it agrees.
      a.TrichYeu=[candidate];
    }
    return {readings:a,additions,conflicts};
  }

  function pdfPageToLines(items, preserveSource=false){
    const lines=[];
    for(const item of items){
      if(!item.str?.trim()||!item.transform)continue;
      const [, , , , x, y]=item.transform;
      let line=lines.find(row=>Math.abs(row.y-y)<2.5);
      if(!line){line={y,atoms:[]};lines.push(line);}
      line.atoms.push({x,t:item.str,w:item.width||0});
    }
    let tableColumns=0, previousY=0;
    return lines.sort((a,b)=>b.y-a.y).map(line=>{
      const atoms=line.atoms.sort((a,b)=>a.x-b.x);
      const groups=[];
      for(const atom of atoms){
        let group=groups.at(-1);
        const last=group?.at(-1);
        if(!last||atom.x-last.x-last.w>20){group=[];groups.push(group);}
        group.push(atom);
      }
      const join=preserveSource?sourceLayoutLine:V4OcrRules.layoutLine;
      const cells=groups.map(join);
      const headers=cells.map(value=>value.toLowerCase());
      if(headers.some(v=>/^(nhiệm vụ|công việc|nội dung(?: công việc| thực hiện)?)$/u.test(v))&&
         headers.some(v=>/^(thời hạn(?: thực hiện| hoàn thành)?|hạn hoàn thành|ngày hạn)$/u.test(v))){
        tableColumns=cells.length;previousY=line.y;
        return cells.join(' | ');
      }
      if(tableColumns&&cells.length===tableColumns&&previousY-line.y<40){
        previousY=line.y;
        return cells.join(' | ');
      }
      tableColumns=0;
      return join(atoms);
    }).join('\n');
  }
  // OCR dự phòng cho PDF có lớp chữ thiếu chữ số, gặp ở một số PDF được ký số.
  // Chỉ thực thi sau khi người dùng nhấn nút. Không tự gửi ảnh tới máy chủ ứng dụng.
  const importLibraries={
    pdfjsLib:'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    mammoth:'https://cdn.jsdelivr.net/npm/mammoth@1.6.0/mammoth.browser.min.js',
    Tesseract:'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'
  };
  const libraryLoads=new Map();
  async function importLibrary(name){
    if(window[name])return;
    if(!libraryLoads.has(name)){
      const pending=new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src=window.desktopAssets ? window.desktopAssets[name] : importLibraries[name];
        script.onload=resolve;
        script.onerror=()=>{script.remove();reject(Error('Không tải được thư viện '+name+'.'));};
        document.head.appendChild(script);
      });
      libraryLoads.set(name,pending);
    }
    try{
      await libraryLoads.get(name);
      if(!window[name])throw Error('Không khởi tạo được thư viện '+name+'.');
    }catch(error){libraryLoads.delete(name);throw error;}
  }
/**
 * PDF /Sig widget appearance numeric reader - browser/Node compatible.
 * Only reads signed PDF bytes already provided by the user; no network or upload.
 * Intended as a fallback when PDF.js text layer lacks digits in upper page header.
 */
async function readSignatureAppearanceHeaderV331(pdfData, pageAnnotations, pageSize){
  const bytes=pdfData instanceof Uint8Array?pdfData:new Uint8Array(pdfData);
  if(bytes.byteLength>20*1024*1024) return {error:'PDF vượt 20MB'};
  let src='';
  // latin1 maps bytes directly to codepoints; chunking avoids call stack limits.
  // Do not use TextDecoder('iso-8859-1'): browsers map it to Windows-1252,
  // corrupting binary compressed streams containing bytes 0x80..0x9F.
  for(let i=0;i<bytes.length;i+=16384)src+=String.fromCharCode.apply(null,bytes.subarray(i,i+16384));
  const objs=new Map();
  const rx=/(?:^|[\r\n])(\d{1,8})\s+(\d+)\s+obj\b/g;
  let m;
  while((m=rx.exec(src))){
    const begin=rx.lastIndex,end=src.indexOf('endobj',begin);
    if(end<0)break;
    if(end-begin<2000000)objs.set(Number(m[1]),src.slice(begin,end));
    rx.lastIndex=end+6;
  }
  // Many signed PDFs pack /Sig widgets and /Font dictionaries into /ObjStm.
  // Expand the contained indirect objects before following /AP, /Font, /ToUnicode references.
  const byteEncoder=(text)=>Uint8Array.from(text,c=>c.charCodeAt(0)&255);
  const memo=new Map();
  async function decodedObj(id){
    if(memo.has(id))return memo.get(id);
    const raw=objs.get(id)||'';
    if(!raw)return '';
    const s=raw.search(/\bstream\r?\n/);
    if(s<0)return raw;
    const marker=raw.slice(s).match(/^stream\r?\n/);
    if(!marker)return '';
    const start=s+marker[0].length;
    let length=null;
    const before=raw.slice(0,s), len=before.match(/\/Length\s+(\d+)\b/);
    if(len)length=Number(len[1]);
    const rawStream=(length!==null&&start+length<=raw.length)?raw.slice(start,start+length):raw.slice(start,raw.indexOf('endstream',start)).replace(/\r?\n$/,'');
    if(!/\/FlateDecode\b/.test(before)){memo.set(id,rawStream);return rawStream;}
    if(typeof DecompressionStream==='undefined')return '';
    try{
      const st=new Blob([byteEncoder(rawStream)]).stream().pipeThrough(new DecompressionStream('deflate'));
      const dec=new Uint8Array(await new Response(st).arrayBuffer());
      let res='';
      for(let i=0;i<dec.length;i+=16384)res+=String.fromCharCode.apply(null,dec.subarray(i,i+16384));
      memo.set(id,res);return res;
    }catch(e){return '';}
  }
  for(const [id,dict] of [...objs]){
    if(!/\/Type\s*\/ObjStm\b/.test(dict))continue;
    const nm=dict.match(/\/N\s+(\d+)/),fst=dict.match(/\/First\s+(\d+)/);
    if(!nm||!fst)continue;
    const data=await decodedObj(id);
    const first=Number(fst[1]),n=Number(nm[1]);
    if(!data||n>1000||first>data.length||first<0)continue;
    const pairs=[...data.slice(0,first).matchAll(/(\d+)\s+(\d+)/g)].slice(0,n)
      .map(x=>[Number(x[1]),Number(x[2])]);
    for(let i=0;i<pairs.length;i++){
      const [objNum,offset]=pairs[i];const end=i+1<pairs.length?pairs[i+1][1]:data.length-first;
      const value=data.slice(first+offset,first+end).trim();
      if(value&&!objs.has(objNum))objs.set(objNum,value);
    }
  }
  function fontRefs(id){
    const o=objs.get(id)||''; const f=o.match(/\/Font\s*<<([\s\S]{0,2000}?)>>/);
    if(!f)return [];
    return [...f[1].matchAll(/\/[A-Za-z\d]+\s+(\d+)\s+\d+\s+R/g)].map(z=>Number(z[1]));
  }
  const cmapCache=new Map();
  async function cmapForFont(id){
    if(cmapCache.has(id))return cmapCache.get(id);
    const obj=objs.get(id)||'';
    const ref=obj.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R\b/);
    if(!ref)return new Map();
    const cm=await decodedObj(Number(ref[1]));
    const mapping=new Map();let mode='';
    for(const line of cm.split(/[\r\n]+/)){
      const s=line.trim();
      if(/beginbfrange\b/.test(s)){mode='range';continue;}
      if(/beginbfchar\b/.test(s)){mode='char';continue;}
      if(/endbfrange|endbfchar/.test(s)){mode='';continue;}
      const hex=[...s.matchAll(/<([0-9A-Fa-f]+)>/g)].map(x=>x[1]);
      if(mode==='char'&&hex.length>=2){mapping.set(parseInt(hex[0],16),hexToUnicode(hex[1]));}
      if(mode==='range'&&hex.length>=3){
        let start=parseInt(hex[0],16),end=parseInt(hex[1],16);
        if(end-start>128)continue;
        if(s.includes('[')){
          for(let k=start;k<=end;k++){const j=k-start+2;if(hex[j])mapping.set(k,hexToUnicode(hex[j]));}
        }else{
          const code=parseInt(hex[2],16);
          for(let k=start;k<=end;k++)mapping.set(k,String.fromCodePoint(code+k-start));
        }
      }
    }
    cmapCache.set(id,mapping);return mapping;
  }
  function hexToUnicode(hex){
    try{if(hex.length%4===0){let out='';for(let k=0;k<hex.length;k+=4)out+=String.fromCharCode(parseInt(hex.slice(k,k+4),16));return out;}return '';}
    catch(e){return '';}
  }
  async function streamText(id){
    const stream=await decodedObj(id);
    if(!stream)return null;
    const fs=fontRefs(id);
    const cmap=fs.length?await cmapForFont(fs[0]):new Map();
    const result=[];
    // Signature value appears as hex glyph strings in Tj / TJ arrays.
    const pieces=[...stream.matchAll(/<([0-9a-fA-F]{4,})>\s*Tj\b/g)];
    for(const p of pieces){
      const h=p[1];let val='';
      const lens=cmap.size?4:2;
      for(let j=0;j+ lens<=h.length;j+=lens){
        const cp=parseInt(h.slice(j,j+lens),16);
        val+=cmap.get(cp)||(cmap.size?'':String.fromCharCode(cp));
      }
      if(val)result.push(val);
    }
    for(const arr of stream.matchAll(/\[([\s\S]{0,400}?)\]\s*TJ\b/g)){
      let val='';for(const match of arr[1].matchAll(/<([0-9A-Fa-f]{2,})>/g)){
        const h=match[1],step=cmap.size?4:2;
        for(let j=0;j+step<=h.length;j+=step){const cp=parseInt(h.slice(j,j+step),16);val+=cmap.get(cp)||(cmap.size?'':String.fromCharCode(cp));}
      }if(val)result.push(val);
    }
    for(const part of stream.matchAll(/\(((?:\\[\s\S]|[^\\()]){1,96})\)\s*Tj\b/g)){
      const literal=part[1].replace(/\\([0-7]{1,3}|[()\\])/g,(_,value)=>/^[0-7]/u.test(value)?String.fromCharCode(parseInt(value,8)):value);
      if(!cmap.size){result.push(literal);continue;}
      let value='';
      for(let i=0;i+1<literal.length;i+=2)value+=cmap.get(literal.charCodeAt(i)*256+literal.charCodeAt(i+1))||'\uFFFD';
      result.push(value);
    }
    const value=result.join('').trim();
    if(!V4DocumentRecognition.signatureNumber(value,true))return null;
    const position=stream.match(/(?:^|\s)1\s+0\s+0(?:\.\d+)?\s+1\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+Tm\b/u);
    return {value,offset:position?position.slice(1).map(Number):null};
  }
  async function findTextInAppearance(id,depth,seen){
    if(depth>6||seen.has(id))return [];
    seen.add(id);
    const own=await streamText(id),out=own?[own]:[];
    const obj=objs.get(id)||'';
    const blocks=[...obj.matchAll(/\/XObject\s*<<([\s\S]{0,5000}?)>>/g)];
    for(const block of blocks){
      for(const rr of block[1].matchAll(/\/[A-Za-z\d]+\s+(\d+)\s+\d+\s+R/g)){
        out.push(...await findTextInAppearance(Number(rr[1]),depth+1,seen));
      }
    }
    return out;
  }
  const candidates=[];
  for(const [id,obj] of objs){
    if(!/\/FT\s*\/Sig\b/.test(obj)||!/\/Subtype\s*\/Widget\b/.test(obj))continue;
    const rectMatch=obj.match(/\/Rect\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/);
    const ap=obj.match(/\/AP\s*<<[\s\S]{0,400}?\/N\s+(\d+)\s+\d+\s+R/);
    if(!rectMatch||!ap)continue;
    const rect=rectMatch.slice(1).map(Number);
    const onPage=(pageAnnotations||[]).some(a=>a.fieldType==='Sig'&&a.rect&&a.rect.every((n,k)=>Math.abs(n-rect[k])<1.1));
    if(!onPage)continue;
    const pageH=(pageSize&&pageSize[1])||842;
    const centerY=pageH-(rect[1]+rect[3])/2;
    const centerX=(rect[0]+rect[2])/2;
    if(centerY<35||centerY>220)continue;
    const arr=await findTextInAppearance(Number(ap[1]),0,new Set());
    if(arr.length===1){
      const {value:rawValue,offset}=arr[0];
      // A number-slot signature may include the printed separator. Never treat
      // a slash-bearing appearance in the date column as a day.
      const value=V4DocumentRecognition.signatureNumber(rawValue,rect[2]<((pageSize&&pageSize[0])||595)*.49);
      if(!value)continue;
      const inside=offset&&offset[0]>=0&&offset[1]>=0&&offset[0]<rect[2]-rect[0]&&offset[1]<rect[3]-rect[1];
      candidates.push({value,x:inside?rect[0]+offset[0]:centerX,y:inside?pageH-rect[1]-offset[1]:centerY,rect});
    }
  }
  const nums=candidates.filter(z=>z.x<((pageSize&&pageSize[0])||595)*.54);
  const dates=candidates.filter(z=>z.x>((pageSize&&pageSize[0])||595)*.54);
  return {number:nums.length===1?nums[0].value:'',day:dates.length===1?dates[0].value:'',candidates,parsedObjects:objs.size};
}



  /**
   * V3.31 - Reconcile page-one signature appearance digits with normal PDF text.
   * Reject numbers from unrelated page annotations and cited documents.
   */
  function matchHeaderSignatureV331(items, sig, width, height){
    const W=Number(width)||595,H=Number(height)||842;
    if(!sig||(!sig.number&&!sig.day))return {number:'',date:'',explanation:'Chữ ký không có số đọc được'};
    const a=(items||[]).filter(it=>it&&it.str&&it.transform).map(it=>({
      t:String(it.str||'').normalize('NFC').replace(/\u00a0/g,' '),
      x:Number(it.transform[4]),y:H-Number(it.transform[5])
    })).filter(x=>Number.isFinite(x.x)&&Number.isFinite(x.y)&&x.y>30&&x.y<210);
    const label=a.filter(x=>x.x<W*.53&&/^\s*S\s*ố(?:\s|[:：]|$)/iu.test(x.t)).sort((x,y)=>x.y-y.y)[0];
    const numbers=(sig.candidates||[]).filter(x=>x.x<W*.53&&x.value===sig.number);
    let number='',date='';
    if(label&&numbers.length===1&&Math.abs(label.y-numbers[0].y)<24){
      const rightStart=a.filter(x=>x.x>W*.4&&/\bngày\b/iu.test(x.t)).map(x=>x.x)
        .reduce((m,x)=>Math.min(m,x),Infinity);
      const leftLimit=Math.min(W*.49,rightStart<Infinity?rightStart-8:W*.49);
      const row=a.filter(x=>x.x>=Math.max(0,label.x-18)&&x.x<leftLimit&&Math.abs(x.y-label.y)<20)
        .sort((x,y)=>x.x-y.x);
      // Join text fragments independently of PDF.js text-item boundaries.
      const flat=row.map(z=>z.t).join('').replace(/[\s\u200b\u00ad]/g,'')
        .replace(/[–—−]/g,'-');
      const afterLabel=flat.slice(flat.search(/Số[:：]?/iu));
      const mark=afterLabel.match(/\/([\p{L}\p{N}&]{2,}(?:-[\p{L}\p{N}&]+){0,10})/u);
      if(mark&&/[\p{L}]/u.test(mark[1])){
        // Handle Party-style: Số: -GM/ĐU, as well as administrative: Số: /GM-SYT.
        const pre=(afterLabel.split('/')[0]||'').replace(/^Số[:：]?/iu,'');
        const partyPrefix=pre.match(/-([\p{L}\p{N}&]{1,20})$/u);
        const v=sig.number+(partyPrefix?'-'+partyPrefix[1]:'')+'/'+mark[1];
        if(/^\d{1,7}(?:-[\p{L}\p{N}&]+)?\/[\p{L}\p{N}&]{2,}(?:-[\p{L}\p{N}&]+){0,10}$/u.test(v))number=v;
      }
    }
    const dateLabels=a.filter(x=>x.x>W*.43&&/\bngày\b/iu.test(x.t));
    const dates=(sig.candidates||[]).filter(x=>x.x>W*.54&&x.value===sig.day);
    if(dates.length===1){
      const lbl=dateLabels.sort((x,y)=>Math.abs(x.y-dates[0].y)-Math.abs(y.y-dates[0].y))[0];
      if(lbl&&Math.abs(lbl.y-dates[0].y)<24){
        // V3.32: Only pieces on the SAME printed line as the date label.
        // Never mix in the national motto above it. PDF.js may split a year
        // into adjacent fragments such as "năm 202" and "6": joining them
        // with an artificial space made the old regex miss the year 2026.
        const datePieces=a.filter(x=>x.x>W*.42&&Math.abs(x.y-lbl.y)<=7)
          .sort((x,y)=>x.x-y.x);
        const dateLine=datePieces.map(x=>x.t).join('')
          .replace(/[\u00a0\u200b\u200c\u200d\u200e\u200f]/g,'')
          .replace(/\s+/g,'');
        // Require "ngày", "tháng" and "năm" on that line, as well as
        // a matching signature-day widget on the same row. No guessing from
        // another date in the body or from the filename.
        const m=/ngày[^\r\n]{0,40}?tháng(\d{1,2})năm(20\d{2})(?!\d)/iu.exec(dateLine);
        if(m){
          const v=m[2]+'-'+m[1].padStart(2,'0')+'-'+sig.day.padStart(2,'0');
          if(isValidDate(v))date=v;
        }
      }
    }
    return {number,date,explanation:'Chữ số nhận từ phần hiển thị chữ ký PDF; ký hiệu và tháng/năm đối chiếu dòng tiêu đề'};
  }


  // KC3: a signature appearance may report its rectangle center instead of the
  // text baseline. Reconcile ONLY a unique numeric widget in the empty number
  // slot on the printed header row. Never use body dates or filename digits.
  function recoverSignedNumberKC3(atoms, signature, W, H){
    const source=atoms.filter(i=>i.str&&i.str.trim()&&i.transform).map(i=>({t:i.str.normalize('NFC').trim(),x:i.transform[4],y:H-i.transform[5],w:i.width||0,word:i.word}));
    const labels=source.filter(p=>/^[Ss][ốỐ](?:\s*[:：.]|\s|$)/u.test(p.t)&&p.x<W*.48&&p.y>H*.02&&p.y<H*.25);
    const found=[];
    for(const label of labels){
      // Restrict textual suffix to this single baseline, before the right column.
      const row=source.filter(p=>Math.abs(p.y-label.y)<=3&&p.x>=label.x-2&&p.x<W*.48&&p.x+p.w<W*.59);
      const line=V4OcrRules.layoutLine(row);
      const missing=line.match(/^[Ss][ốỐ]\s*[:：.]?\s*((?:[-–]\s*[\p{Lu}\d]{1,16}\s*)?\/\s*[\p{Lu}][\p{Lu}\d]{0,15}(?:\s*[-–]\s*(?:TTg|[\p{Lu}\d]{1,16})){0,5})\s*$/u);
      if(!missing)continue;
      const suffix=missing[1].replace(/\s+/g,'').replace(/–/g,'-');
      // Widget must be inside the header's left block, overlap the baseline
      // (small tolerance for descenders), and occupy the gap before the suffix.
      const explicitSuffix=row.find(p=>p!==label&&/^\s*(?:[-–][\p{Lu}\d]+)?\//u.test(p.t));
      const rightEdge=explicitSuffix?explicitSuffix.x+2:Math.max(...row.map(p=>p.x+p.w));
      const candidates=(signature.candidates||[]).filter(z=>{
        if(!/^\d{1,7}$/u.test(z.value)||!Array.isArray(z.rect)||z.rect.length!==4)return false;
        const [x0,y0,x1,y1]=z.rect;
        return x0>=label.x+5&&x1<=Math.min(rightEdge,W*.49)+3&&
          label.y>=H-y1-4&&label.y<=H-y0+5&&Math.abs(z.y-label.y)<=16;
      });
      if(candidates.length!==1)continue;
      const candidate=candidates[0].value+suffix;
      if(strictNumber405('Số: '+candidate)===candidate)found.push(candidate);
    }
    return unique405(found);
  }

  async function openHeader(page, items, bytes){
    const [x,y,right,top]=page.view;
    const W=right-x,H=top-y;
    const atoms=items.filter(item=>item.transform).map(item=>{
      const transform=[...item.transform];transform[4]-=x;transform[5]-=y;
      return {...item,transform};
    });
    const header=header405(atoms,W,H);
    header.source='pdf-layout';
    header.TrichYeuCenter=pdfCenterTitleV322(atoms,W,H,header.headerRow);
    let inspection=pdfSourceHeader(atoms,W,H);
    header.sourceReadings=inspection.readings;
    if(header.TrichYeuCenter&&header.sourceReadings.TrichYeu[0]?.endsWith(header.TrichYeuCenter)&&header.sourceReadings.TrichYeu[0]!==header.TrichYeuCenter){
      // A left-column V/v heading precedes the legacy continuation-only summary.
      header.TrichYeu=header.sourceReadings.TrichYeu[0];
      header.TrichYeuCenter='';
    }else if(header.sourceReadings.TrichYeu[0]!==header.TrichYeu)header.sourceReadings.TrichYeu=[];
    if((header.SoKyHieu||inspection.readings.SoKyHieu.length)&&(header.NgayBanHanh||inspection.readings.NgayBanHanh.some(value=>value.iso)))return header;
    try{
      const annotations=(await page.getAnnotations({intent:'any'})).filter(a=>
        a.fieldType==='Sig'&&a.rect&&top-(a.rect[1]+a.rect[3])/2<H*.28);
      if(!annotations.length)return header;
      const started=Date.now();
      const signature=await readSignatureAppearanceHeaderV331(bytes,annotations,[right,top]);
      header.signatureMs=Date.now()-started;
      const slots={candidates:(signature.candidates||[]).map(candidate=>({...candidate,rect:candidate.rect?.map((value,i)=>value-(i%2?y:x))}))};
      inspection=pdfSourceHeader(atoms,W,H,slots);
      header.contested.push(...inspection.conflicts);
      header.sourceReadings=inspection.readings;
      if(header.sourceReadings.TrichYeu[0]!==header.TrichYeu)header.sourceReadings.TrichYeu=[];
      if(inspection.additions.length){
        header.sourceOrigins={SoKyHieu:'signature-slot'};
        header.sourceAtoms=inspection.additions.map(atom=>({str:atom.t,transform:[1,0,0,1,atom.x+x,atom.y+y],width:atom.w}));
      }
      const digits=(signature.candidates||[]).filter(z=>/^\d{1,7}$/u.test(z.value))
        .map(z=>({str:z.value,transform:[1,0,0,1,z.x-x,H-z.y],width:0}));
      const recovered=header405(atoms.concat(digits),W,H);
      const signedNumber=recoverSignedNumberKC3(atoms,signature,W,H);
      const recoveredNumber=!header.SoKyHieu&&!header.contested.includes('SoKyHieu')&&(signedNumber&&recovered.SoKyHieu&&signedNumber!==recovered.SoKyHieu?'':(signedNumber||recovered.SoKyHieu));
      const recoveredDate=!header.NgayBanHanh&&!header.contested.includes('NgayBanHanh')&&recovered.NgayBanHanh;
      header.origins={};
      if(recoveredNumber){header.SoKyHieu=recoveredNumber;header.origins.SoKyHieu='signature-slot';}
      if(recoveredDate){header.NgayBanHanh=recoveredDate;header.origins.NgayBanHanh='signature-slot';}
      if(recoveredNumber||recoveredDate)header.SigDiagnosticV331='Đã ghép chữ số hiển thị vào dòng tiêu đề đối chiếu.';
    }catch(_){header.SigDiagnosticV331='Không đọc được lớp hiển thị chữ ký.';}
    return header;
  }

  function createRecognition(){
    const workers=new Map();
    return {
      worker(language='vie'){
        if(!workers.has(language))workers.set(language,importLibrary('Tesseract')
          .then(()=>Tesseract.createWorker(language,1,window.desktopAssets?window.desktopAssets.workerOptions:{})));
        return workers.get(language);
      },
      async close(){
        await Promise.allSettled([...workers.values()].map(async worker=>(await worker).terminate()));
      }
    };
  }

  function recognitionCanvas(width,height,ratio){
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.ceil(width*ratio));
    canvas.height=Math.max(1,Math.ceil(height*ratio));
    return canvas;
  }

  function rasterWords(data){
    const lines=data.lines?.length?data.lines:data.blocks?.flatMap(block=>block.paragraphs.flatMap(p=>p.lines))||[];
    return (lines.length?lines.flatMap(line=>line.words):data.words||[]).filter(word=>word.text&&word.bbox);
  }
  function scanDayRegion(words,width,height,headerRow){
    const normalized=word=>word.text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
    const anchors=words.filter(word=>normalized(word)==='ngay'&&word.bbox.x0>width*.44&&
      word.bbox.y1<height*.24&&(headerRow===null||Math.abs(word.bbox.y1/height-headerRow)<.035));
    const candidates=[];
    for(const start of anchors){
      const band=words.filter(word=>word.bbox.x0>start.bbox.x1&&Math.abs(word.bbox.y1-start.bbox.y1)<height*.009)
        .sort((a,b)=>a.bbox.x0-b.bbox.x0);
      const end=band.findIndex(word=>normalized(word)==='thang');
      if(end<0)continue;
      const tail=band.slice(end).map(word=>normalized(word)).join(' ');
      const match=tail.match(/^thang\s+(\d{1,2})\s+nam\s+(\d{4})(?!\d)/u);
      if(!match)continue;
      const bound=band[end].bbox;
      const top=Math.max(0,Math.min(start.bbox.y0,bound.y0)-height*.006);
      const bottom=Math.min(height,Math.max(start.bbox.y1,bound.y1)+height*.003);
      const left=start.bbox.x1+1,right=bound.x0-1;
      if(right-left<5||right-left>width*.095)continue;
      candidates.push({left,top,width:right-left,height:bottom-top,month:match[1],year:match[2]});
    }
    return candidates.length===1?candidates[0]:null;
  }
  async function readIsolatedDay(canvas,worker,region){
    if(!region||!worker.setParameters)return '';
    const answers=[];
    for(const scale of [2,3]){
      const image=recognitionCanvas(region.width+region.height*.33+12,region.height+12,scale);
      try{
        const ctx=image.getContext('2d');
        ctx.fillStyle='#fff';ctx.fillRect(0,0,image.width,image.height);
        ctx.save();
        // Upright an isolated italic digit without redrawing or changing the source page.
        ctx.transform(1,0,scale===2?.22:.30,1,0,0);
        ctx.drawImage(canvas,region.left,region.top,region.width,region.height,6*scale,6*scale,region.width*scale,region.height*scale);
        ctx.restore();
        if(scale===3){
          const pixels=ctx.getImageData(0,0,image.width,image.height);
          for(let i=0;i<pixels.data.length;i+=4){
            const shade=(pixels.data[i]*299+pixels.data[i+1]*587+pixels.data[i+2]*114)/1000;
            const value=Math.max(0,Math.min(255,(shade-110)*1.7+110));
            pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=value;
          }
          ctx.putImageData(pixels,0,0);
        }
        await worker.setParameters({tessedit_pageseg_mode:scale===2?'8':'7',tessedit_char_whitelist:'0123456789'});
        const {data}=await worker.recognize(image);
        const day=data.text.trim();
        answers.push(/^\d{1,2}$/u.test(day)&&data.confidence>=45
          ?date405('ngày '+day+' tháng '+region.month+' năm '+region.year):'');
      }finally{
        image.width=image.height=0;
        await worker.setParameters({tessedit_char_whitelist:''});
      }
    }
    return answers[0]&&answers[0]===answers[1]?answers[0]:'';
  }

  async function readDateLineSecondModel(canvas,recognition,region){
    if(!region)return '';
    const worker=await recognition.worker('eng');
    const left=Math.floor(canvas.width*.46),width=Math.floor(canvas.width*.49);
    const answers=[];
    for(const [shear,scale] of [[.22,1],[.28,1.15],[.17,1]]){
      const image=recognitionCanvas(width+48,region.height+12,scale);
      try{
        const ctx=image.getContext('2d');
        ctx.fillStyle='#fff';ctx.fillRect(0,0,image.width,image.height);
        ctx.transform(1,0,shear,1,0,0);
        ctx.drawImage(canvas,left,region.top,width,region.height,15*scale,6*scale,width*scale,region.height*scale);
        await worker.setParameters({tessedit_pageseg_mode:'7'});
        const {data}=await worker.recognize(image);
        const match=data.text.normalize('NFD').replace(/\p{M}/gu,'')
          .match(/\bngay\s+(\d{1,2})\s+thang\s+(\d{1,2})\s+nam\s+(\d{4})(?!\d)/iu);
        answers.push(data.confidence>=70&&match&&Number(match[2])===Number(region.month)&&match[3]===region.year
          ?date405('ngày '+match[1]+' tháng '+match[2]+' năm '+match[3]):'');
        if(answers.length===2 && answers[0] && answers[0]===answers[1])return answers[0];
      }finally{image.width=image.height=0;}
    }
    const observed=answers.filter(Boolean);
    return observed.length>=2?unique405(observed):'';
  }
  // Recovery of a missing number: two bounded reads of the same labelled row.
  // Agreement is evidence, not permission to override a different source.
  function croppedNumber405(text){
    return unique405(cleanPdfText(text).split('\n').map(line=>strictNumber405(line.replace(/^S[06ôo]\s*[:：]/iu,'Số:'))));
  }
  function recoverCroppedNumber405(first,second,raw,issuer){
    const a=croppedNumber405(first),b=croppedNumber405(second);
    if(!a||a!==b||V4DocumentRecognition.numberReview(a,raw,issuer))return '';
    const text=V4DocumentRecognition.header(raw);
    if(text.contested.includes('SoKyHieu')||(text.SoKyHieu&&text.SoKyHieu!==a))return '';
    return a;
  }
  async function analyzeRaster(canvas,recognition,wantHeader){
    const worker=await recognition.worker();
    const {data}=await worker.recognize(canvas,{rotateAuto:true},{blocks:true});
    const text=cleanPdfText(data.text);
    let header=wantHeader?ocrHeader405(data,canvas):null;
    if(wantHeader&&text&&header&&Math.abs(data.rotateRadians||0)<.005){
      const originalNumber=header.SoKyHieu;
      if(originalNumber)header.SoKyHieu='';
      const region=async (x,width,top,height,scale=1.6)=>{
        const rectangle={left:Math.floor(canvas.width*x),top:Math.floor(canvas.height*top),
          width:Math.floor(canvas.width*width),height:Math.floor(canvas.height*height)};
        const detail=recognitionCanvas(rectangle.width,rectangle.height,scale);
        try{
          const ctx=detail.getContext('2d');
          ctx.fillStyle='#fff';ctx.fillRect(0,0,detail.width,detail.height);
          ctx.drawImage(canvas,rectangle.left,rectangle.top,rectangle.width,rectangle.height,0,0,detail.width,detail.height);
          return cleanPdfText((await worker.recognize(detail)).data.text);
        }finally{detail.width=detail.height=0;}
      };
      try{
        const ambiguousDecisionCode=/\/(?:\d{4}\/)?QD(?:-|$)/u.test(originalNumber||'');
        if(ambiguousDecisionCode)header.contested.push('SoKyHieu');
        if(originalNumber&&!ambiguousDecisionCode&&header.headerRow!==null){
          await worker.setParameters?.({tessedit_pageseg_mode:'7'});
          const words=data.words||data.blocks?.flatMap(b=>b.paragraphs.flatMap(p=>p.lines.flatMap(l=>l.words)))||[];
          const row=words.filter(w=>w.bbox&&w.bbox.x1<canvas.width*.49&&
            Math.abs(w.bbox.y1/canvas.height-header.headerRow)<.013);
          let numberLine;
          if(row.length){
            const boxes=row.map(w=>w.bbox);
            const left=Math.max(0,Math.min(...boxes.map(b=>b.x0))-6);
            const top=Math.max(0,Math.min(...boxes.map(b=>b.y0))-5);
            const right=Math.min(canvas.width,Math.max(...boxes.map(b=>b.x1))+6);
            const bottom=Math.min(canvas.height,Math.max(...boxes.map(b=>b.y1))+5);
            numberLine=await region(left/canvas.width,(right-left)/canvas.width,top/canvas.height,(bottom-top)/canvas.height);
          }else numberLine=await region(.05,.42,Math.max(0,header.headerRow-.023),.028);
          // Lượt đầu đã đọc nhãn Số. Lượt cắt chỉ đối chiếu phần ký hiệu.
          const confirmed=unique405(numberLine.split('\n').map(line=>strictNumber405(line.replace(/^S[06]\s*[:：]/iu,'Số:'))));
          if(confirmed===originalNumber)header.SoKyHieu=originalNumber;
          else header.contested.push('SoKyHieu');
        }
        if(!originalNumber&&header.headerRow!==null&&!header.contested?.includes('SoKyHieu')){
          await worker.setParameters?.({tessedit_pageseg_mode:'7'});
          const row=header.headerRow;
          const first=await region(.025,.46,Math.max(0,row-.026),.035);
          if(croppedNumber405(first)){
            const second=await region(.02,.47,Math.max(0,row-.03),.04,2.1);
            const recovered=recoverCroppedNumber405(first,second,text,header.CoQuan);
            if(recovered)header.SoKyHieu=recovered;
            else {
              const a=croppedNumber405(first),b=croppedNumber405(second),c=V4DocumentRecognition.header(text).SoKyHieu;
              if(b&&(a!==b||(c&&c!==a)))header.contested.push('SoKyHieu');
            }
          }
        }
        if(!header.NgayBanHanh&&!header.contested?.includes('NgayBanHanh')){
          const row=header.headerRow;
          {
            const isolated=scanDayRegion(rasterWords(data),canvas.width,canvas.height,row);
            header.NgayBanHanh=await readIsolatedDay(canvas,worker,isolated);
            if(!header.NgayBanHanh){
              try{header.NgayBanHanh=await readDateLineSecondModel(canvas,recognition,isolated);}catch(_){}
            }
          }
          if(!header.NgayBanHanh){
          if(row!==null)await worker.setParameters?.({tessedit_pageseg_mode:'7'});
          const right=await region(.45,.50,row===null?.045:Math.max(0,row-.021),row===null?.13:.031);
          header.NgayBanHanh=unique405(right.split('\n').map(date405));
          const unclear=right.match(/\bngày\s*([\[/|])(\d)\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/iu);
          if(!header.NgayBanHanh&&unclear&&row!==null&&worker.setParameters){
            const words=data.words||data.blocks?.flatMap(b=>b.paragraphs.flatMap(p=>p.lines.flatMap(l=>l.words)))||[];
            const possible=words.filter(word=>word.bbox&&word.bbox.x0>=canvas.width*.45&&
              Math.abs(word.bbox.y1/canvas.height-row)<.018&&new RegExp('^[\\[/|]'+unclear[2]+'$','u').test(word.text));
            if(possible.length===1){
              const box=possible[0].bbox;
              const x=Math.max(0,box.x0-6),y=Math.max(0,box.y0-6);
              const w=Math.min(canvas.width,box.x1+6)-x,h=Math.min(canvas.height,box.y1+6)-y;
              try{
                await worker.setParameters({tessedit_char_whitelist:'0123456789'});
                const day=await region(x/canvas.width,w/canvas.width,y/canvas.height,h/canvas.height);
                if(/^\d{2}$/u.test(day)&&day.endsWith(unclear[2])){
                  header.NgayBanHanh=date405('ngày '+day+' tháng '+unclear[3]+' năm '+unclear[4]);
                }
              }finally{await worker.setParameters({tessedit_char_whitelist:''});}
            }
          }
        }
        }
        if(!header.CoQuan){
          await worker.setParameters?.({tessedit_pageseg_mode:'6'});
          const primary=await region(.08,.36,.045,Math.max(.04,(header.headerRow??.143)-.052));
          const known=V4OcrRules.scanIssuer(primary.split('\n'));
          const bottom=Math.min(.20,header.headerRow??.14);
          const left=await region(.025,.44,.022,Math.max(.04,bottom-.029));
          const extended=V4DocumentRecognition.issuerFromHeader(left.split('\n'));
          const plain=value=>value.normalize('NFD').replace(/\p{M}/gu,'');
          const marks=value=>value.normalize('NFD').length-plain(value).length;
          header.CoQuan=V4DocumentRecognition.repairIssuerLabels(known && (plain(known)!==plain(extended)||marks(known)>=marks(extended))?known:extended);
        }
      }catch(_){/* Giữ kết quả đọc toàn trang khi vùng tiêu đề không đọc được. */}
      finally{try{await worker.setParameters?.({tessedit_pageseg_mode:'6'});}catch(_){}}
      if(originalNumber&&!header.SoKyHieu&&!header.contested?.includes('SoKyHieu'))header.unverified=['SoKyHieu'];
    }
    if(header?.CoQuan)header.CoQuan=V4DocumentRecognition.repairIssuerLabels(header.CoQuan);
    const fallback=wantHeader&&text&&!header?textHeader405(text):null;
    if(fallback){fallback.SoKyHieu='';fallback.unverified=['SoKyHieu'];}
    const resultHeader=header||fallback;
    if(resultHeader)resultHeader.source='ocr-header';
    return {text,rawText:data.text,header:resultHeader,confidence:data.confidence};
  }

  function pdfHeaderSlots(page,items,fields){
    const [left,bottom,right,top]=page.view;
    const width=right-left,height=top-bottom;
    const atoms=items.filter(a=>a.transform&&a.str?.trim()&&a.transform[5]>top-height*.27)
      .map(a=>({text:a.str.trim(),x:a.transform[4],y:a.transform[5],width:a.width||0,size:Math.abs(a.transform[3])||12}));
    const slots=[];
    for(const anchor of atoms){
      const number=/^s\s*[ốo]\s*[:：]$/iu.test(anchor.text)&&anchor.x<left+width*.48;
      const day=/(?:^|,\s*)(?:.*?,\s*)?ng[aà]y$/iu.test(anchor.text)&&anchor.x>left+width*.38;
      if(number&&!fields.includes('SoKyHieu')||day&&!fields.includes('NgayBanHanh')||!number&&!day)continue;
      const row=atoms.filter(a=>Math.abs(a.y-anchor.y)<2.5&&a.x>anchor.x).sort((a,b)=>a.x-b.x);
      if(number){
        const suffix=row.find(a=>/^[/–-]/u.test(a.text)&&a.x<left+width*.51);
        if(suffix&&row[0]===suffix)slots.push({key:'SoKyHieu',kind:'digits',anchor,next:suffix});
        else if(!row.some(a=>a.x<left+width*.47))slots.push({key:'SoKyHieu',kind:'code',anchor,next:{x:left+width*.47}});
      }
      if(day){
        const month=row.find(a=>/^th[aá]ng(?:\s|\d|$)/iu.test(a.text));
        const year=row.find(a=>/^n[aă]m(?:\s|\d|$)/iu.test(a.text));
        if(month&&row[0]===month)slots.push({key:'NgayBanHanh',kind:'day',anchor,next:month});
        if(month&&year&&/^th[aá]ng$/iu.test(month.text)&&row[row.indexOf(month)+1]===year)
          slots.push({key:'NgayBanHanh',kind:'month',anchor:month,next:year});
        if(year&&/^n[aă]m$/iu.test(year.text)&&row.at(-1)===year)
          slots.push({key:'NgayBanHanh',kind:'year',anchor:year,next:{x:right-14}});
        if(!month&&!year&&row.length===0)slots.push({key:'NgayBanHanh',kind:'date',anchor,next:{x:right-14}});
      }
    }
    return slots.filter(({anchor,next})=>next.x-anchor.x-anchor.width>=5).slice(0,6);
  }

  async function readPdfHeaderObjects(page,items,fields,recognition){
    const slots=pdfHeaderSlots(page,items,fields);
    if(!slots.length)return {atoms:[],regions:0};
    const base=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:Math.min(5,4200/base.width)});
    const image=recognitionCanvas(viewport.width,Math.ceil(viewport.height*.33),1);
    const additions=[];
    let regions=0,retries=0,worker,secondary;
    try{
      await page.render({canvasContext:image.getContext('2d'),viewport,
        annotationMode:pdfjsLib.AnnotationMode?.ENABLE??1,background:'#fff'}).promise;
      worker=await recognition.worker();
      for(const {key,kind,anchor,next} of slots){
        const left=anchor.x+anchor.width;
        const [a,b,c,d]=viewport.convertToViewportRectangle([left,anchor.y-anchor.size*.23,next.x,anchor.y+anchor.size*1.13]);
        const x=Math.max(0,Math.ceil(Math.min(a,c))),y=Math.max(0,Math.floor(Math.min(b,d)));
        const w=Math.min(image.width,Math.floor(Math.max(a,c)))-x;
        const h=Math.min(image.height,Math.ceil(Math.max(b,d)))-y;
        if(w<10||h<12)continue;
        const crop=recognitionCanvas(w+20,h+20,1);
        try{
          const context=crop.getContext('2d');
          context.fillStyle='#fff';context.fillRect(0,0,crop.width,crop.height);
          context.drawImage(image,x,y,w,h,10,10,w,h);
          const numeric=!['code','date'].includes(kind);
          const pattern={digits:/^\d{1,7}$/u,day:/^\d{1,2}$/u,month:/^\d{1,2}$/u,year:/^\d{4}$/u,
            code:/^\d[^\r\n]{0,119}$/u,date:/^\d[^\r\n]{2,60}$/u}[kind];
          const pixels=context.getImageData(0,0,crop.width,crop.height).data;
          let first=w,last=-1,topInk=h,bottomInk=-1;
          const columns=new Uint8Array(w);
          for(let row=10;row<h+10;row++)for(let col=10;col<w+10;col++){
            const i=(row*crop.width+col)*4;
            if(pixels[i]+pixels[i+1]+pixels[i+2]<330){
              const xx=col-10,yy=row-10;
              first=Math.min(first,xx);last=Math.max(last,xx);
              topInk=Math.min(topInk,yy);bottomInk=Math.max(bottomInk,yy);
              columns[xx]=1;
            }
          }
          if(last<first)continue;
          const glyphs=columns.reduce((n,p,i)=>n+(p&&!columns[i-1]?1:0),0);
          await worker.setParameters?.({tessedit_pageseg_mode:'7',tessedit_char_whitelist:numeric?'0123456789':''});
          regions++;
          let {data}=await worker.recognize(crop);
          let value=data.text.trim();
          if(numeric&&(data.confidence<65||!pattern.test(value)||value.length<glyphs)){
            // Change the segmentation and isolate the ink tightly for the second reading.
            const tight=recognitionCanvas(last-first+50,bottomInk-topInk+25,2);
            try{
              const trimmed=tight.getContext('2d');
              trimmed.fillStyle='#fff';trimmed.fillRect(0,0,tight.width,tight.height);
              trimmed.setTransform(2,0,kind==='digits'?0:.48,2,12,12);
              trimmed.drawImage(crop,first+10,topInk+10,last-first+1,bottomInk-topInk+1,6,6,last-first+1,bottomInk-topInk+1);
              secondary=await recognition.worker('eng');
              await secondary.setParameters?.({tessedit_pageseg_mode:'7',tessedit_char_whitelist:'0123456789'});
              const retry=(await secondary.recognize(tight)).data;
              retries++;
              const second=retry.text.trim();
              if(data.confidence>=80&&retry.confidence>=80&&pattern.test(value)&&pattern.test(second)&&second!==value)continue;
              if(pattern.test(second)&&(second===value||(retry.confidence>=65&&(second.length===glyphs||!pattern.test(value)||data.confidence<40&&second.length>=value.length)))){
                value=second;
                data={confidence:second===data.text.trim()?Math.max(55,data.confidence,retry.confidence):retry.confidence};
              }else if(value.length<glyphs||pattern.test(second)&&second!==value)continue;
            }finally{tight.width=tight.height=0;}
          }
          if(!Number.isFinite(data.confidence)||data.confidence<55||!pattern.test(value))continue;
          const pos=viewport.convertToPdfPoint(x+first,y);
          const end=viewport.convertToPdfPoint(x+last+1,y);
          additions.push({str:value,transform:[1,0,0,1,Math.min(pos[0],end[0]),anchor.y],width:Math.abs(end[0]-pos[0]),key,confidence:data.confidence});
        }finally{crop.width=crop.height=0;}
      }
      return {atoms:additions,regions,retries};
    }finally{
      image.width=image.height=0;
      for(const active of new Set([worker,secondary]))if(active)await active.setParameters?.({tessedit_pageseg_mode:'6',tessedit_char_whitelist:''});
    }
  }

  function applyPdfHeaderObjects(header,page,items,objectText){
    const [x,y,right,top]=page.view;
    const merged=items.concat(header?.sourceAtoms||[],objectText);
    const atoms=merged.filter(atom=>atom.transform).map(atom=>{
      const transform=[...atom.transform];transform[4]-=x;transform[5]-=y;
      return {...atom,transform};
    });
    const inspection=pdfSourceHeader(atoms,right-x,top-y);
    const readings={...header.sourceReadings};
    const origins={...header.sourceOrigins};
    const confirmed=[];
    for(const key of new Set(objectText.map(atom=>atom.key))){
      const values=inspection.readings[key];
      if(values.length!==1||key==='NgayBanHanh'&&!values[0].iso||header.contested.includes(key))continue;
      readings[key]=values;
      origins[key]='pdf-rendered-object';
      confirmed.push(key);
    }
    return {...header,sourceReadings:readings,sourceOrigins:origins,
      sourceAtoms:(header.sourceAtoms||[]).concat(objectText.filter(atom=>confirmed.includes(atom.key)))};
  }

  async function recognizePdfPage(page, recognition, wantHeader, headerOnly=false, fields=[]){
    const base=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:Math.min(3,3200/Math.max(base.width,base.height))});
    const canvas=recognitionCanvas(viewport.width,viewport.height,1);
    try{
      const canvasContext=canvas.getContext('2d');
      if(headerOnly){
        canvasContext.fillStyle='#fff';
        canvasContext.fillRect(0,0,canvas.width,canvas.height);
        canvasContext.beginPath();
        const field=fields.length===1?fields[0]:'';
        const from=field==='NgayBanHanh'?canvas.width*.4:0;
        const to=['SoKyHieu','CoQuan'].includes(field)?canvas.width*.53:canvas.width;
        canvasContext.rect(from,0,to-from,Math.ceil(canvas.height*.32));
        canvasContext.clip();
      }
      await page.render({canvasContext,viewport}).promise;
      return await analyzeRaster(canvas,recognition,wantHeader);
    }finally{canvas.width=canvas.height=0;}
  }

  async function readPdfIssuerBlock(page,block,recognition){
    const [left,bottom,,top]=page.view;
    const viewport=page.getViewport({scale:4});
    const [x0,y0,x1,y1]=block.bounds;
    const rect=viewport.convertToViewportRectangle([x0+left,top-y1,x1+left,top-y0]);
    const x=Math.floor(Math.min(rect[0],rect[2])),y=Math.floor(Math.min(rect[1],rect[3]));
    const canvas=recognitionCanvas(Math.abs(rect[2]-rect[0]),Math.abs(rect[3]-rect[1]),1);
    let worker;
    try{
      await page.render({canvasContext:canvas.getContext('2d'),viewport,transform:[1,0,0,1,-x,-y],
        annotationMode:pdfjsLib.AnnotationMode?.ENABLE??1,background:'#fff'}).promise;
      worker=await recognition.worker();
      await worker.setParameters?.({tessedit_pageseg_mode:'6',tessedit_char_whitelist:''});
      const {data}=await worker.recognize(canvas);
      const lines=data.text.split(/\r?\n/u).map(line=>line.trim()).filter(line=>/\p{L}/u.test(line));
      const fold=value=>value.normalize('NFD').replace(/\p{M}/gu,'').replace(/\s+/gu,' ').toLowerCase();
      const anchor=fold(block.value);
      const start=lines.findIndex(line=>fold(line)===anchor||fold(line).startsWith(anchor+' '));
      const continuation=[];
      for(const line of lines.slice(start+1)){
        if(/^(?:so\s*[:：]|v\s*\/\s*v|ve viec)/u.test(fold(line)))break;
        continuation.push(line);
      }
      if(data.confidence<65||start<0||!continuation.length||
         continuation.some(line=>!/^[\p{L}\p{M} ,&.–-]+$/u.test(line)||line!==line.toLocaleUpperCase('vi')||
           /^(?:cong hoa|doc lap|dang cong san|co quan thuong truc)\b/u.test(fold(line))||
           V4DocumentRecognition.isTitle(line)||V4DocumentRecognition.subjectStop.test(line)))return null;
      const chosen=block.raw.split('\n').concat(continuation);
      return {...block,value:chosen.join(' '),raw:chosen.join('\n'),context:chosen,needsOcr:false,fromOcr:true,confidence:data.confidence};
    }finally{
      canvas.width=canvas.height=0;
    }
  }

  async function readPdf(file, mode, recognition, progress){
    await importLibrary('pdfjsLib');
    pdfjsLib.GlobalWorkerOptions.workerSrc=window.desktopAssets ? window.desktopAssets.pdfWorker : 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const bytes=new Uint8Array(await file.arrayBuffer());
    const loading=pdfjsLib.getDocument({isEvalSupported:false,data:bytes.slice()});
    try{
      const pdf=await loading.promise;
      const limit=mode==='header'?1:Math.min(pdf.numPages,120);
      const pages=[], flags=[], stages=[];
      let header=null, allow=mode!=='auto', asked=allow;
      const timings={textMs:0,headerMs:0,signatureMs:0,rasterMs:0,headerRasterMs:0,objectRasterMs:0};
      for(let n=1;n<=limit;n++){
        progress('Đang đọc trang '+n+'/'+limit+'…');
        const page=await pdf.getPage(n);
        try{
          let text='',items=[];
          try{
            let started=Date.now();
            ({items}=await page.getTextContent());
            timings.textMs+=Date.now()-started;
            if(n===1){
              started=Date.now();
              header=await openHeader(page,items,bytes);
              timings.headerMs+=Date.now()-started;
              timings.signatureMs+=header?.signatureMs||0;
            }
            started=Date.now();
            text=pdfPageToLines(items.concat(n===1?header?.sourceAtoms||[]:[]),true);
            timings.textMs+=Date.now()-started;
          }catch(_){flags.push('Trang '+n+': không đọc được lớp chữ.');}
          const sparse=V4OcrRules.needsRecognition(text);
          let decision=V4DocumentRecognition.decidePdfPage(text,header,n===1,mode==='header');
          const stage={page:n,source:text?'pdf-text':'no-text',reason:decision.reason,ocr:'not-needed'};
          stages.push(stage);
          if(decision.read){
            if(!asked){asked=true;allow=confirm('Trang PDF cần đọc ảnh để bổ sung chữ hoặc tiêu đề. OCR chạy trong trình duyệt và tải thư viện, bộ chữ tiếng Việt. Chỉ xử lý tài liệu được phép. Tiếp tục?');}
            if(allow&&n===1&&header&&mode!=='all'&&items.length){
              const started=Date.now();
              try{
                if(header.issuerBlock?.needsOcr&&!header.issuerBlock.fromOcr){
                  stage.issuerOcr='review';
                  const block=await readPdfIssuerBlock(page,header.issuerBlock,recognition);
                  if(block){
                    header={...header,CoQuan:block.value,issuerBlock:block};
                    stage.issuerOcr='read';
                  }
                }
                const meta=V4DocumentRecognition.sourceMetadata(text,header);
                const missing=['SoKyHieu','NgayBanHanh'].filter(key=>!meta[key]);
                const objects=await readPdfHeaderObjects(page,items,missing,recognition);
                stage.objectRegions=objects.regions;
                stage.objectRetries=objects.retries||0;
                if(objects.atoms.length){
                  header=applyPdfHeaderObjects(header,page,items,objects.atoms);
                  text=pdfPageToLines(items.concat(header.sourceAtoms),true);
                }
                if(objects.atoms.length||stage.issuerOcr==='read'){
                  decision=V4DocumentRecognition.decidePdfPage(text,header,true,false);
                  if(!decision.read){stage.ocr='read';stage.region=objects.atoms.length?'objects':'issuer-block';}
                }
              }catch(_){stage.objectOcr='failed';}
              timings.objectRasterMs+=Date.now()-started;
            }
            if(allow&&!decision.read){pages.push(text);continue;}
            if(allow)try{
              const started=Date.now();
              const headerOnly=n===1&&!sparse&&mode!=='all';
              const meta=headerOnly?V4DocumentRecognition.sourceMetadata(text,header):null;
              const missing=meta?Object.keys(metadataFields).filter(key=>!meta[key]):[];
              const result=await recognizePdfPage(page,recognition,n===1,headerOnly,missing);
              timings[headerOnly?'headerRasterMs':'rasterMs']+=Date.now()-started;
              stage.region=headerOnly?'header':'page';
              const scanned=result.rawText||result.text;
              if(n===1&&scanned&&(sparse||result.confidence>=55))header=mergeOcr405(header,result.header);
              stage.ocr=scanned?(result.confidence>=55?'read':'low-confidence'):'empty';
              if(scanned&&(!text||sparse&&(result.confidence>=55||!V4OcrRules.needsRecognition(scanned)))){
                text=scanned;
                if(n===1)header={...(header||{}),textSource:'ocr-header'};
              }
              const point=Math.round(result.confidence||0);
              flags.push('Trang '+n+': '+(scanned?'OCR '+point+'/100'+(point<70?' · cần đối chiếu':''):'OCR không đọc được chữ')+'.');
            }catch(_){stage.ocr='failed';flags.push('Trang '+n+': lỗi OCR, giữ phần chữ đọc được.');}
            else{stage.ocr='declined';flags.push('Trang '+n+': đã bỏ qua OCR ảnh.');}
          }else flags.push('Trang '+n+': lớp chữ PDF.');
          pages.push(text);
        }finally{page.cleanup();}
      }
      if(mode!=='header'&&pdf.numPages>limit)flags.push('Đã đọc '+limit+'/'+pdf.numPages+' trang.');
      return {pages,header,flags,stages,timings};
    }finally{try{await loading.destroy();}catch(_){}}
  }

  async function readImage(file, recognition){
    const image=await createImageBitmap(file);
    const canvas=recognitionCanvas(image.width,image.height,Math.min(1,3200/Math.max(image.width,image.height)));
    try{
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const result=await analyzeRaster(canvas,recognition,true);
      return {pages:[result.rawText||result.text],header:result.header,stages:[{page:1,source:'image',reason:'image-input',ocr:result.text?(result.confidence>=55?'read':'low-confidence'):'empty'}],flags:['Ảnh: OCR '+Math.round(result.confidence||0)+'/100.']};
    }finally{image.close();canvas.width=canvas.height=0;}
  }

  function commitImport(file, mode, result){
    const field=$('#dText');
    const isPdf=/\.pdf$/iu.test(file.name);
    const headerOnly=mode==='header';
    const text=result.pages.join('\n\n');
    if(!text.trim()&&!Object.keys(metadataFields).some(key=>result.header?.[key])){
      throw Error('Không nhận diện được chữ. Có thể nhập nội dung trực tiếp hoặc thử đọc lại.');
    }
    app.currentPdfFile=isPdf?file:null;
    if(!headerOnly){
      app.pdfPages=isPdf||/\.(?:png|jpe?g)$/iu.test(file.name)?result.pages:null;
      app.ocrFile=file;app.ocrFullText=text;field.value=text.slice(0,22000);
      if(text.length>22000)result.flags.push('Nội dung lưu tối đa 22.000 ký tự như V3; gợi ý mốc đọc từ toàn bộ phần chữ đã nhận diện.');
    }
    if(app.ocrFile===file)app.pdfHeader=result.header;
    fillMetadata(V4DocumentRecognition.sourceMetadata(result.pages[0]||'',result.header));
    for(const id of ['ocrFirst','ocrSmart'])$('#'+id).style.display=isPdf?'inline-flex':'none';
    const status=$('#ocrBuildStatus');
    status.textContent='Smart OCR · '+(headerOnly?'đã đọc lại tiêu đề':'đã đọc '+result.pages.length+' trang hoặc phần chữ')+'. Đối chiếu các trường trước khi lưu.';
    $('#ocrResult')?.remove();
    if(result.flags.length){
      const details=document.createElement('details');
      details.id='ocrResult';details.className='note';
      const summary=document.createElement('summary');summary.textContent='Chi tiết kết quả từng trang';
      const log=document.createElement('pre');log.textContent=result.flags.join('\n');log.style.whiteSpace='pre-wrap';
      details.append(summary,log);$('#suggestions').before(details);
    }
    parseSuggestions();
  }

  async function runImport(file,mode){
    const field=$('#dText');
    if(!file||!field||app.fileReading||app.savingDoc)return;
    if(file.size>12*1024*1024){note('Chỉ hỗ trợ tệp dưới 12 MB.',true);return;}
    const name=file.name.toLowerCase();
    const image=/\.(?:png|jpe?g)$/u.test(name);
    if((image||mode!=='auto')&&!confirm('Đọc ảnh bằng OCR ngay trên trình duyệt. Chỉ xử lý tài liệu được phép. Tiếp tục?'))return;
    if(mode!=='header'&&field.value.trim()&&field.value!==app.ocrFullText?.slice(0,22000)&&
      !confirm('Đọc lại toàn văn sẽ thay phần nội dung chữ đã chỉnh. Tiếp tục?'))return;
    const recognition=createRecognition();
    const overlay=$('#busy'),old=overlay.textContent;
    app.fileReading=true;busy(true);
    try{
      let result;
      if(name.endsWith('.pdf'))result=await readPdf(file,mode,recognition,text=>{overlay.textContent=text;});
      else if(image)result=await readImage(file,recognition);
      else{
        let text;
        if(name.endsWith('.txt'))text=await file.text();
        else if(name.endsWith('.docx')){
          await importLibrary('mammoth');
          text=(await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()})).value;
        }else throw Error('Chỉ hỗ trợ PDF, DOCX, TXT, PNG hoặc JPEG.');
        result={pages:[text],header:null,flags:[]};
      }
      if($('#dText')===field&&$('#modal').classList.contains('on'))commitImport(file,mode,result);
    }catch(error){
      if(name.endsWith('.pdf')&&$('#dText')===field&&mode==='auto'){
        app.currentPdfFile=file;$('#ocrFirst').style.display=$('#ocrSmart').style.display='inline-flex';
      }
      note(error.message,true);
    }finally{
      await recognition.close();overlay.textContent=old;app.fileReading=false;busy(false);
    }
  }

  function readFile(file){return runImport(file,'auto');}

  async function saveDoc() {
    if(app.fileReading||app.savingDoc)return;
    readDueEditors();
    var payload={
      ID:app.editing||'',Loai:$('#dLoai').value,SoKyHieu:$('#dSo').value,
      NgayBanHanh:toIsoDateVN($('#dNgay').value),CoQuan:$('#dCoQuan').value,
      TrichYeu:$('#dTrich').value,NoiDungChu:$('#dText').value,
      LienKetHoSo:$('#dLink').value,deadlines:app.selectedDues
    };
    if(!isValidDate(payload.NgayBanHanh)){note('Ngày ban hành không hợp lệ. Hãy nhập theo dạng ngày/tháng/năm, ví dụ 31/10/2026.',true);$('#dNgay').focus();return;}
    if(!payload.TrichYeu.trim()){note('Anh cần nhập trích yếu.',true);return;}
    for(var i=0;i<payload.deadlines.length;i++){
      if(!payload.deadlines[i].TenMoc.trim()||!isValidDate(payload.deadlines[i].NgayHan)){
        note('Cần nhập tên và ngày hợp lệ cho từng mốc hạn.',true);return;
      }
    }
    if(payload.deadlines.length>20||payload.NoiDungChu.length>22000){note('Tối đa 20 mốc và 22.000 ký tự nội dung chữ mỗi lần lưu.',true);return;}
    app.savingDoc=true;busy(true);
    try{await api('saveDocument',payload);app.savingDoc=false;closeModal();busy(false);note('Đã lưu văn bản. Danh sách đang đồng bộ.');void refreshQuietV308('data');}
    catch(e){note(e.message,true);}finally{app.savingDoc=false;busy(false);}
  }
  async function showDoc(id) {
    busy(true);
    try{
      var d=await api('getDocumentDetail',id);
      var list=app.dues.filter(function(x){return x.VanBanID===id;});
      var html='<div class="detailbody"><p><span class="pill soft">'+(d.Loai==='DEN'?'Văn bản đến':'Văn bản đi')+'</span></p><h2>'+esc(d.TrichYeu)+'</h2>'+
        '<p><strong>Số, ký hiệu:</strong> '+esc(d.SoKyHieu||'—')+'　<strong>Ngày:</strong> '+vnDate(d.NgayBanHanh)+'</p><p><strong>Cơ quan:</strong> '+esc(d.CoQuan||'—')+'</p>';
      if(d.LienKetHoSo)html+='<p><a href="'+esc(d.LienKetHoSo)+'" rel="noopener noreferrer" target="_blank">Mở hồ sơ công việc</a></p>';
      html+='<div class="sectionline">Mốc hạn <button class="btn secondary tiny" data-act="newDue" data-id="'+esc(id)+'">＋ Thêm mốc hạn</button></div>';
      list.forEach(function(m){html+='<div class="candidate"><button class="titlelink" data-act="due" data-id="'+esc(m.ID)+'">'+esc(m.TenMoc)+'</button><p>Hạn: '+vnDate(m.NgayHan)+' · '+status(m).label+'</p></div>';});
      if(!list.length)html+='<p>Chưa có mốc hạn được xác nhận.</p>';
      html+='<div class="sectionline">Nội dung chữ đã lưu</div><pre>'+esc(d.NoiDungChu||'Không lưu nội dung chữ')+'</pre></div>';
      modal('Thông tin văn bản',html,
  '<button class="btn secondary" id="cancel">Đóng</button>'+
  '<button class="btn danger" id="deleteDoc">Xóa văn bản</button>'+
  '<button class="btn" id="editDoc">Sửa văn bản</button>'
);
      $('#cancel').onclick=closeModal;
      $('#editDoc').onclick=function(){docForm(d,d.Loai);};
$('#deleteDoc').onclick = async function() {
  var soMoc = app.dues.filter(function(m) {
    return m.VanBanID === id;
  }).length;

  var thongBao =
    'Anh/chị có chắc chắn muốn xóa văn bản này?\n\n' +
    'Số, ký hiệu: ' + (d.SoKyHieu || 'Không có') + '\n' +
    'Số mốc hạn liên quan: ' + soMoc + '\n\n' +
    'Văn bản và các mốc hạn liên quan sẽ bị xóa vĩnh viễn.';

  if (!confirm(thongBao)) return;

  busy(true);
  try {
    await api('deleteDocument', id);
    closeModal();
    await reload();
    note('Đã xóa văn bản và các mốc hạn liên quan.');
  } catch (e) {
    note(e.message, true);
  } finally {
    busy(false);
  }
};

    }catch(e){note(e.message,true);}finally{busy(false);}
  }
  function dueForm(m) {
    var d=docOf(m.VanBanID);
    var html='<div class="note" style="margin-bottom:12px">'+esc(short(d.TrichYeu||'Văn bản',210))+'</div><div class="formgrid">'+
      input('Tên mốc hạn *','mName','text',m.TenMoc,true)+input('Ngày hạn *','mDate','text',m.NgayHan ? vnDate(m.NgayHan) : '')+
      '<div class="field"><label>Trạng thái</label><select id="mState"><option value="CHUA_XONG">Chưa hoàn thành</option><option value="HOAN_THANH">Đã hoàn thành</option></select></div>'+ 
      '<div class="field span"><label>Câu văn bản làm căn cứ</label><textarea id="mSource" rows="3">'+esc(m.CanCu||'')+'</textarea></div><div class="field span"><label>Ghi chú</label><textarea id="mNote" rows="2">'+esc(m.GhiChu||'')+'</textarea></div></div>';
    modal(m.ID?'Sửa mốc hạn':'Thêm mốc hạn',html,'<button class="btn secondary" id="cancel">Đóng</button><button class="btn" id="saveDue">Lưu mốc hạn</button>');
    $('#mState').value=m.TrangThai||'CHUA_XONG';$('#cancel').onclick=closeModal;
    $('#saveDue').onclick=async function(){
      var ngayNhap = $('#mDate').value.trim();
var ngayISO = toIsoDateVN(ngayNhap);

if (!$('#mName').value.trim() || !ngayISO) {
  note('Vui lòng nhập tên mốc và ngày hạn hợp lệ theo DD/MM/YYYY.', true);
  return;
}

var data = {
  ID: m.ID || '',
  VanBanID: m.VanBanID,
  TenMoc: $('#mName').value,
  NgayHan: ngayISO,
  TrangThai: $('#mState').value,
  CanCu: $('#mSource').value,
  GhiChu: $('#mNote').value
};
      busy(true);
      try{await api('saveMilestone',data);closeModal();busy(false);note('Đã lưu mốc hạn. Danh sách đang đồng bộ.');void refreshQuietV308('data');}
      catch(e){note(e.message,true);}finally{busy(false);}
    };
  }
  async function toggle(id) {
    var m=app.dues.find(function(x){return x.ID===id;});if(!m)return;
    var done=m.TrangThai!=='HOAN_THANH';
    if(!confirm(done?'Xác nhận đã hoàn thành mốc hạn này?':'Mở lại mốc hạn này để theo dõi tiếp?'))return;
    busy(true);
    try{await api('setMilestoneStatus',id,done);busy(false);note(done?'Đã hoàn thành. Đang đồng bộ.':'Đã mở lại mốc hạn. Đang đồng bộ.');void refreshQuietV308('data');}
    catch(e){note(e.message,true);}finally{busy(false);}
  }
  function calEsc(v){return esc(v||'');}
  function calendarV32(){
    var month=app.calendarMonth||app.today.slice(0,7), y=Number(month.slice(0,4)),m=Number(month.slice(5,7));
    var first=(new Date(Date.UTC(y,m-1,1)).getUTCDay()+6)%7;
    var count=new Date(Date.UTC(y,m,0)).getUTCDate();
    var rows='<div class="cal-toolbar"><div class="filters"><button class="btn secondary" data-act="calPrev">‹ Trước</button><strong class="filter-title" style="padding:10px">Tháng '+m+'/'+y+'</strong><button class="btn secondary" data-act="calNext">Sau ›</button><button class="btn secondary" data-act="calToday">Hôm nay</button></div><button class="btn" data-act="calAdd">＋ Thêm lịch</button></div>';
    rows+='<div class="card panel"><div class="cal-grid">';
    ['T2','T3','T4','T5','T6','T7','CN'].forEach(function(x){rows+='<div class="cal-week">'+x+'</div>';});
    for(var blank=0;blank<first;blank++)rows+='<div class="cal-day emptyday"></div>';
    for(var d=1;d<=count;d++){
      var iso=month+'-'+String(d).padStart(2,'0');
      var events=app.events.filter(function(e){return e.Ngay===iso&&e.TrangThai!=='HUY';});
      var dues=app.dues.filter(function(x){return x.NgayHan===iso&&x.TrangThai!=='HOAN_THANH';});
      rows+='<div class="cal-day '+(iso===app.today?'is-today':'')+'"><strong>'+d+'</strong>';
      events.forEach(function(e){rows+='<button class="cal-event" data-act="calEdit" data-id="'+calEsc(e.ID)+'">'+calEsc(e.GioBatDau)+' · '+calEsc(short(e.NoiDung,45))+'</button>';});
      dues.forEach(function(e){rows+='<button type="button" class="cal-deadline" data-act="due" data-id="'+calEsc(e.ID)+'">⏰ '+calEsc(short(e.TenMoc,40))+'</button>';});
      rows+='</div>';
    }
    rows+='</div></div>';
    var monthEvents=app.events.filter(function(e){return e.Ngay&&e.Ngay.slice(0,7)===month&&e.TrangThai!=='HUY';}).map(function(e){return {day:e.Ngay,time:e.GioBatDau||'',name:e.NoiDung||'',place:e.DiaDiem||'',id:e.ID,kind:'event'};});
    var monthDues=app.dues.filter(function(e){return e.NgayHan&&e.NgayHan.slice(0,7)===month&&e.TrangThai!=='HOAN_THANH';}).map(function(e){return {day:e.NgayHan,time:'',name:e.TenMoc||'',place:'Hạn văn bản',id:e.ID,kind:'deadline'};});
    var agenda=monthEvents.concat(monthDues).sort(function(a,b){return (a.day+a.time).localeCompare(b.day+b.time);});
    rows+='<section class="card panel mobile-agenda"><div class="panelhead"><h2>Lịch và hạn theo ngày</h2><span class="subdued">'+agenda.length+' mục trong tháng</span></div>';
    if(agenda.length){rows+='<div class="agenda-stack">';agenda.forEach(function(e){rows+='<div class="agenda-row '+(e.kind==='deadline'?'deadline':'')+'"><div class="agenda-clock">'+esc(e.day.slice(8,10))+'/'+esc(e.day.slice(5,7))+'<br><small>'+esc(e.time||'Hạn')+'</small></div><div class="agenda-main"><strong>'+esc(short(e.name,110))+'</strong><small>'+esc(e.place)+'</small></div><button class="btn secondary tiny" data-act="'+(e.kind==='deadline'?'due':'calEdit')+'" data-id="'+esc(e.id)+'">Mở</button></div>';});rows+='</div>';}
    else rows+='<div class="empty">Tháng này chưa có lịch công tác hoặc hạn đang mở.</div>';
    rows+='</section><p class="subdued" style="margin-top:12px">Xanh ngọc: lịch công tác · Vàng cam: hạn văn bản. Thao tác vào “Mở” để xem chi tiết.</p>';
    container.innerHTML=rows;
  }
  async function loadCalendarV32(){
    try{var r=await api('getCalendarV32');app.events=r.events||[];}
    catch(e){note('Không đọc được lịch: '+e.message,true);}
  }
  function calendarFormV32(e){
    e=e||{};
    var h='<div class="formgrid">'+
      input('Ngày *','cDate','date',e.Ngay||app.today)+input('Bắt đầu *','cStart','time',e.GioBatDau||'08:00')+
      input('Kết thúc *','cEnd','time',e.GioKetThuc||'09:00')+
      '<div class="field"><label>Loại lịch</label><select id="cType"><option value="HOP">Họp</option><option value="CONG_TAC">Công tác</option><option value="KHAC">Khác</option></select></div>'+
      input('Nội dung *','cName','text',e.NoiDung||'')+input('Địa điểm','cPlace','text',e.DiaDiem||'')+
      input('Người chủ trì','cLead','text',e.ChuTri||'')+
      '<div class="field"><label>Nhắc trước</label><select id="cRem"><option value="KHONG">Không nhắc</option><option value="30">30 phút</option><option value="60">1 giờ</option><option value="1440">1 ngày</option></select></div>'+
      '<div class="field"><label>Trạng thái</label><select id="cStatus"><option value="DU_KIEN">Dự kiến</option><option value="XAC_NHAN">Đã xác nhận</option><option value="HUY">Hủy</option></select></div>'+
      '<div class="field span"><label>Ghi chú</label><textarea id="cNote">'+esc(e.GhiChu||'')+'</textarea></div></div>';
    modal(e.ID?'Sửa lịch công tác':'Thêm lịch công tác',h,'<button class="btn secondary" id="cClose">Đóng</button>'+(e.ID?'<button class="btn danger" id="cDelete">Xóa</button>':'')+'<button class="btn" id="cSave">Lưu lịch</button>');
    $('#cType').value=e.Loai||'CONG_TAC';$('#cRem').value=e.NhacTruoc||'KHONG';$('#cStatus').value=e.TrangThai||'DU_KIEN';$('#cClose').onclick=closeModal;
    $('#cSave').onclick=async function(){
      var d={ID:e.ID||'',Ngay:$('#cDate').value,GioBatDau:$('#cStart').value,GioKetThuc:$('#cEnd').value,Loai:$('#cType').value,NoiDung:$('#cName').value,DiaDiem:$('#cPlace').value,ChuTri:$('#cLead').value,NhacTruoc:$('#cRem').value,TrangThai:$('#cStatus').value,GhiChu:$('#cNote').value};
      // Xác nhận ghi thành công trước; không chờ tải lại lịch mới đóng hộp thoại.
      var saveButton=$('#cSave');if(saveButton.disabled)return;
      saveButton.disabled=true;
      busy(true);
      try{
        var result=await api('saveCalendarV32',d);
        var updated=Object.assign({},e,d,{ID:String(result&&result.id||e.ID||'')});
        if(updated.ID){
          var at=app.events.findIndex(function(x){return x.ID===updated.ID;});
          if(at>=0)app.events[at]=updated;else app.events.push(updated);
        }
        closeModal();
        busy(false);
        drawCalendarAfterSaveV308();
        note('Đã lưu lịch công tác. Danh sách đang đồng bộ.');
        void refreshQuietV308('calendar');
      }catch(err){note('Không lưu được lịch: '+err.message,true);}
      finally{busy(false);if(saveButton.isConnected)saveButton.disabled=false;}
    };
    if(e.ID)$('#cDelete').onclick=async function(){
      if(!confirm('Xóa lịch công tác này?'))return;
      var delButton=$('#cDelete');if(delButton.disabled)return;
      delButton.disabled=true;busy(true);
      try{
        await api('deleteCalendarV32',e.ID);
        app.events=app.events.filter(function(x){return x.ID!==e.ID;});
        closeModal();busy(false);drawCalendarAfterSaveV308();
        note('Đã xóa lịch. Danh sách đang đồng bộ.');
        void refreshQuietV308('calendar');
      }catch(err){note('Không xóa được lịch: '+err.message,true);}
      finally{busy(false);if(delButton.isConnected)delButton.disabled=false;}
    };
  }
  // V3.0.8: Làm mới dữ liệu SAU khi đã xác nhận lưu, không khóa giao diện.
  // Lỗi đọc lại không được biến thành thông báo 'Lưu thất bại'.
  var quietRefreshSeqV308=0;
  function refreshQuietV308(kind){
    var token=++quietRefreshSeqV308;
    var isCalendar=kind==='calendar';
    return api(isCalendar?'getCalendarV32':'getAppData').then(function(result){
      if(token!==quietRefreshSeqV308)return;
      var failed=[];
      if(isCalendar)app.events=(result&&result.events)||[];
      else{
        var r=result||{};
        app.docs=r.docs||[];app.dues=r.dues||[];app.email=r.email||'';
        app.today=r.today||app.today;app.webAppUrl=r.webAppUrl||'';
        app.spreadsheetUrl=r.spreadsheetUrl||'';
      }
      try{render();}catch(e){console.error('[V3.0.8] Lỗi vẽ lại:',e);failed.push('hiển thị');}
      if(failed.length)note('Đã lưu, nhưng chưa vẽ lại được danh sách. Hãy tải lại trang.',true);
    }).catch(function(err){
      console.error('[V3.0.8] Không đọc lại được dữ liệu:',err);
      note('Đã lưu dữ liệu, nhưng chưa đọc lại được danh sách. Hãy tải lại trang.',true);
    });
  }
  function drawCalendarAfterSaveV308(){
    try{
      if(app.view==='home')home();
      else if(app.view==='calendar')calendarV32();
      else render();
    }catch(err){
      console.error('[V3.0.8] Da luu, nhung ve giao dien loi:',err);
      note('Da luu du lieu, nhung khong hien thi duoc. Hay tai lai trang.',true);
    }
  }
  async function reload(){
    busy(true);
    try{
      var result=await api('getAppData');
      app.docs=result.docs||[];app.dues=result.dues||[];app.email=result.email||'';
      app.today=result.today||new Date().toISOString().slice(0,10);
      app.webAppUrl=result.webAppUrl||'';app.spreadsheetUrl=result.spreadsheetUrl||'';
      await loadCalendarV32();
      render();
    }catch(e){
      container.innerHTML='<div class="card empty"><strong>Không đọc được Google Sheets</strong><p>'+esc(e.message)+'</p></div>';
      note(e.message,true);
    }finally{busy(false);}
  }
  
  document.addEventListener('click',function(e){
    var nav=e.target.closest('.navbtn');
    if(nav){setView(nav.dataset.view);return;}

    var b=e.target.closest('[data-act]');
    if(!b)return;

    var act=b.dataset.act,id=b.dataset.id;

    if(act==='homeFilter'){app.homeFilter=b.dataset.value;app.homePage=0;home();return;}
    if(act==='homePage'){app.homePage=(app.homePage||0)+Number(b.dataset.value);home();return;}
    if(act==='showView'){
      setView(b.dataset.value);
      return;
    }
    if(act==='homePrev'||act==='homeNext'){
      var parts=(app.dashboardMonth||app.today.slice(0,7)).split('-').map(Number);
      app.dashboardMonth=new Date(Date.UTC(parts[0],parts[1]-1+(act==='homeNext'?1:-1),1)).toISOString().slice(0,7);
      app.dashboardDay=app.dashboardMonth+'-01';
      home();return;
    }
    if(act==='homeDay'){
      app.dashboardDay=b.dataset.value;
      home();return;
    }
    if(act==='calToday'||act==='goCalendarToday'){
      app.calendarMonth=app.today.slice(0,7);
      setView('calendar');
      return;
    }

    if(act==='calAdd'){calendarFormV32();return;}

    if(act==='calEdit'){
      calendarFormV32(app.events.find(x=>x.ID===id));
      return;
    }

    if(act==='calPrev'||act==='calNext'){
      var base=app.calendarMonth||app.today.slice(0,7);
      var parts=base.split('-').map(Number);
      app.calendarMonth=new Date(Date.UTC(
        parts[0],
        parts[1]-1+(act==='calNext'?1:-1),
        1
      )).toISOString().slice(0,7);
      calendarV32();
      return;
    }

    if(act==='doc'){showDoc(id);return;}

    if(act==='due'){
      var item=app.dues.find(function(x){return x.ID===id;});
      if(item)dueForm(item);
      return;
    }

    if(act==='newDue'){dueForm({VanBanID:id});return;}

    if(act==='toggle'){toggle(id);return;}

    if(act==='kpiFilter'){
      app.view='deadlines';
      app.search='';
      app.filter=b.dataset.value;
      render();
      return;
    }

    if(act==='filter'){
      app.filter=b.dataset.value;
      deadlines();
      return;
    }

    if(act==='removeDraft'){
      readDueEditors();
      app.selectedDues.splice(Number(b.dataset.idx),1);
      renderDueEditors();
      return;
    }

    // Lưu email nhận thông báo.
    if(act==='saveEmail'){
      busy(true);
      api('saveReminderEmail',$('#reminderEmail').value)
        .then(function(r){
          app.email=r.email;
          note('Đã lưu email.');
        })
        .catch(function(err){
          note(err.message,true);
        })
        .finally(function(){
          busy(false);
        });
      return;
    }

    // Gửi email kiểm tra.
    if(act==='testEmail'){
      busy(true);
      api('sendTestEmail')
        .then(function(){
          note('Đã gửi email kiểm tra.');
        })
        .catch(function(err){
          note(err.message,true);
        })
        .finally(function(){
          busy(false);
        });
      return;
    }

    // Bật nhắc hạn tự động hằng ngày.
    if(act==='enableReminder'){
      if(!confirm(
        'Bật nhắc hạn qua email hằng ngày vào khoảng 7 giờ sáng?'
      ))return;

      busy(true);
      api('batNhacHanHangNgay')
        .then(function(){
          note('Đã bật nhắc hạn hằng ngày thành công.');
        })
        .catch(function(err){
          note(err.message,true);
        })
        .finally(function(){
          busy(false);
        });
      return;
    }

  });

  var globalSearch=$('#globalSearch');
  if(globalSearch){
    globalSearch.addEventListener('keydown',function(e){
      if(e.key==='Enter'){
        e.preventDefault();app.view='documents';app.filter='all';app.search=globalSearch.value.trim();render();
        var local=$('#search');if(local)local.focus();
      }
    });
    window.addEventListener('keydown',function(e){
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
        e.preventDefault();globalSearch.focus();globalSearch.select();
      }
    });
  }
  $('#newDocBtn').addEventListener('click',function(){
    docForm(null,app.view==='DI'?'DI':'DEN');
  });

  $('#closeModal').onclick=closeModal;

  $('#modal').addEventListener('click',function(e){
    if(e.target===$('#modal'))closeModal();
  });

  window.addEventListener('keydown',function(e){
    if(e.key==='Escape')closeModal();
  });

  if(window.google&&google.script&&google.script.run){
    reload();
  }else{
    app.today=new Date().toISOString().slice(0,10);
    render();
    note('Chế độ xem thử. Khi triển khai Apps Script, dữ liệu sẽ lấy từ Google Sheets.');
  }
})();

/* V3.0.8 RC: Khong khoa giao dien khi doc lai sau luu, giu API V3.0.4. */

;(function(){if(document.getElementById('v31-liquid-glass'))return;var el=document.createElement('style');el.id='v31-liquid-glass';el.textContent="\n\n/* V4.0 — Liquid Glass, local development. Existing DOM/API unchanged. */\nhtml[data-v31-theme]{color-scheme:light;--ink:#18314b;--muted:#506980;--glass:rgba(255,255,255,.77);--glass-strong:#f8fbff;--edge:rgba(77,117,156,.23);--fg:#18314b;--soft:#526a81;--accent:#1766d0;--canvas:#e9f0fa;--field:#fff;--hover:#dceaff;--shadow:0 10px 32px #385d8b14}\nhtml[data-v31-theme=dark]{color-scheme:dark;--glass:rgba(23,39,62,.82);--glass-strong:#172941;--edge:rgba(163,193,230,.22);--fg:#eaf3ff;--soft:#b0c4df;--accent:#91c5ff;--canvas:#101c30;--field:#1d304b;--hover:#284468;--shadow:0 10px 32px #0003}\nhtml[data-v31-theme] body{background:var(--canvas);color:var(--fg);font-family:'Segoe UI',system-ui,sans-serif}\nhtml[data-v31-theme] .shell{gap:16px;padding:16px;background:radial-gradient(ellipse at 15% 0,#6ebaff28,transparent 54%),radial-gradient(ellipse at 85% 90%,#50c5b524,transparent 48%),var(--canvas)}\nhtml[data-v31-theme] .main{background:none;color:var(--fg)}\nhtml[data-v31-theme] .side,html[data-v31-theme] .topbar,html[data-v31-theme] .card,html[data-v31-theme] .panel,html[data-v31-theme] .modal{background:var(--glass);border:1px solid var(--edge);border-radius:22px;box-shadow:var(--shadow);color:var(--fg);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}\nhtml[data-v31-theme] .side{top:16px;min-height:calc(100dvh - 32px);padding:20px 12px;overflow:visible}\nhtml[data-v31-theme] .side:after{display:none}html[data-v31-theme] .brand{border-color:var(--edge)}html[data-v31-theme] .brand strong{color:var(--fg)!important}\nhtml[data-v31-theme] .brand small,html[data-v31-theme] .sidefoot,html[data-v31-theme] .sidefoot strong,html[data-v31-theme] .topbar .desc,html[data-v31-theme] .subdued,html[data-v31-theme] .empty,html[data-v31-theme] .empty p,html[data-v31-theme] .panel p,html[data-v31-theme] .help,html[data-v31-theme] .idline,html[data-v31-theme] .tbl .idline,html[data-v31-theme] .minirow span,html[data-v31-theme] .mini-event small,html[data-v31-theme] .agenda-main small,html[data-v31-theme] .report-tile small{color:var(--soft)}\nhtml[data-v31-theme] .navbtn{color:var(--fg);border-radius:14px}html[data-v31-theme] .navbtn:hover{background:var(--hover);color:var(--fg)}html[data-v31-theme] .navbtn.active{background:linear-gradient(110deg,#267ce5,#1758bb);color:white;box-shadow:0 5px 18px #1766d02b}\nhtml[data-v31-theme] .topbar h1,html[data-v31-theme] .panel h2,html[data-v31-theme] .panelhead h2,html[data-v31-theme] .titlelink,html[data-v31-theme] .dash-due .dash-due-info button,html[data-v31-theme] .filter-title,html[data-v31-theme] .settings h2,html[data-v31-theme] .report-box h3,html[data-v31-theme] .report-tile .v,html[data-v31-theme] .mini-event strong,html[data-v31-theme] .mini-event button,html[data-v31-theme] .cal-toolbar strong,html[data-v31-theme] .modalhead h2{color:var(--fg)}\nhtml[data-v31-theme] .header-eyebrow,html[data-v31-theme] .panel-link,html[data-v31-theme] .mini-agenda-title{color:var(--accent)}\nhtml[data-v31-theme] .topsearch,html[data-v31-theme] .today-head,html[data-v31-theme] .search,html[data-v31-theme] .btn.secondary,html[data-v31-theme] .chip,html[data-v31-theme] .field input,html[data-v31-theme] .field textarea,html[data-v31-theme] .field select,html[data-v31-theme] .xbtn{background:var(--field);color:var(--fg);border:1px solid var(--edge)}\nhtml[data-v31-theme] .topsearch input{color:var(--fg);background:transparent}html[data-v31-theme] .topsearch input::placeholder,html[data-v31-theme] .search::placeholder{color:var(--soft)}\nhtml[data-v31-theme] .content{padding:22px 0 40px;max-width:1700px}html[data-v31-theme] .stats{gap:14px}\nhtml[data-v31-theme] button.stat.stat-link{border:1px solid #ffffff55;border-radius:22px;box-shadow:0 8px 22px #0e438322;backdrop-filter:none}html[data-v31-theme] button.stat.stat-link.total{background:linear-gradient(135deg,#287ee5,#184f9f)}html[data-v31-theme] button.stat.stat-link.processing{background:linear-gradient(135deg,#ac7216,#87500c)}html[data-v31-theme] button.stat.stat-link.urgent{background:linear-gradient(135deg,#dc5369,#a52945)}html[data-v31-theme] button.stat.stat-link.done{background:linear-gradient(135deg,#168e70,#096044)}\nhtml[data-v31-theme] .tbl th,html[data-v31-theme] .mini-cal-tools button,html[data-v31-theme] .key-hint{background:var(--hover);color:var(--fg);border-color:var(--edge)}html[data-v31-theme] .tbl td,html[data-v31-theme] .dash-due,html[data-v31-theme] .mini-event,html[data-v31-theme] .mini-agenda,html[data-v31-theme] .minirow{color:var(--fg);border-color:var(--edge)}html[data-v31-theme] .tbl tbody tr:hover{background:var(--hover)}html[data-v31-theme] .dash-due .dash-due-info small,html[data-v31-theme] .mini-cal .week,html[data-v31-theme] .cal-week{color:var(--soft)}\nhtml[data-v31-theme] .mini-cal .day,html[data-v31-theme] .cal-day{color:var(--fg);background:var(--glass-strong);border-color:var(--edge)}html[data-v31-theme] .mini-cal .day.selected,html[data-v31-theme] .mini-cal .day:hover{background:#1766d0;color:white}html[data-v31-theme] .cal-day.is-today{background:var(--hover);border-color:var(--accent)}html[data-v31-theme] .cal-day.emptyday{opacity:.5}\nhtml[data-v31-theme] .agenda-row,html[data-v31-theme] .due-card,html[data-v31-theme] .report-box{background:var(--glass-strong);color:var(--fg);border-color:var(--edge)}html[data-v31-theme] .agenda-main strong,html[data-v31-theme] .due-meta b{color:var(--fg)}\nhtml[data-v31-theme] .modal{background:var(--glass-strong)}html[data-v31-theme] .modalhead,html[data-v31-theme] .modalfoot{background:transparent;border-color:var(--edge)}html[data-v31-theme] .modal .field label,html[data-v31-theme] .field label,html[data-v31-theme] .settings .field label{color:var(--fg)}html[data-v31-theme] .modal .field input,html[data-v31-theme] .modal .field textarea,html[data-v31-theme] .modal .field select,html[data-v31-theme] .modal .candidate,html[data-v31-theme] .modal .btn.secondary{background:var(--field);color:var(--fg);border-color:var(--edge)}\nhtml[data-v31-theme] .modal .candidate p,html[data-v31-theme] .modal .help{color:var(--soft)}html[data-v31-theme] .detailbody pre,html[data-v31-theme] .duechip{background:var(--field);color:var(--fg);border-color:var(--edge)}\nhtml[data-v31-theme] .v31-controls{display:flex;gap:5px;align-items:center;flex-wrap:wrap}html[data-v31-theme] .v31-controls button{font-size:11px;padding:7px 10px;min-height:34px}\nhtml[data-v31-theme] #boot305{background:var(--canvas);color:var(--fg)}html[data-v31-theme] #boot305 .boot-hint{color:var(--soft)}\nhtml[data-v31-effects=off] *,html[data-v31-effects=off] *:before,html[data-v31-effects=off] *:after{animation:none!important;transition:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}html[data-v31-effects=off] .card,html[data-v31-effects=off] .side,html[data-v31-effects=off] .topbar{background:var(--glass-strong)}\n@media(prefers-reduced-motion:reduce){html[data-v31-theme] *,html[data-v31-theme] *:before,html[data-v31-theme] *:after{animation:none!important;transition:none!important}}\n@media(max-width:700px){html[data-v31-theme] .shell{padding:8px;display:block}html[data-v31-theme] .side{position:static;min-height:0;padding:10px;margin-bottom:10px}html[data-v31-theme] .topbar{padding:12px}html[data-v31-theme] .content{padding:12px 0 30px}html[data-v31-theme] .v31-controls{width:100%}html[data-v31-theme] .stats{gap:9px}}\n\n\nhtml[data-v31-theme]{--glass:rgba(255,255,255,.48);--glass-strong:#f3f7fc;--edge:rgba(255,255,255,.72);--fg:#182c46;--soft:#475e78;--canvas:#dce8f8;--shadow:0 18px 48px #334f7820,inset 0 1px 0 #ffffffc9}\nhtml[data-v31-theme=dark]{--glass:rgba(25,39,61,.56);--glass-strong:#1c2a40;--edge:#a8c5ff30;--fg:#edf4ff;--soft:#b7c8df;--canvas:#0d1527;--shadow:0 18px 48px #0005,inset 0 1px 0 #ffffff19}\nhtml[data-v31-theme] .shell{padding:22px;gap:22px;background:radial-gradient(ellipse at 10% 10%,#75acfc66,transparent 45%),radial-gradient(ellipse at 85% 15%,#b6a2f45c,transparent 48%),radial-gradient(ellipse at 78% 90%,#5ad1ce66,transparent 46%),var(--canvas)}\nhtml[data-v31-theme] .side{width:220px;top:22px;min-height:calc(100dvh - 44px);border-radius:30px;padding:22px 13px}\nhtml[data-v31-theme] .topbar{border-radius:30px;padding:22px;min-height:105px}html[data-v31-theme] .topbar h1{font-size:25px;letter-spacing:-.8px}\nhtml[data-v31-theme] .card,html[data-v31-theme] .panel,html[data-v31-theme] .side,html[data-v31-theme] .topbar{backdrop-filter:blur(25px) saturate(145%);-webkit-backdrop-filter:blur(25px) saturate(145%);box-shadow:var(--shadow)}\nhtml[data-v31-theme] .navbtn{font-size:14px;padding:14px 13px;transition:background .2s,transform .2s}html[data-v31-theme] .navbtn.active{background:var(--glass-strong);color:var(--accent);box-shadow:0 4px 14px #264b7822,inset 0 1px 0 #ffffff55}html[data-v31-theme] .navbtn:hover{transform:translateX(2px)}\nhtml[data-v31-theme] .stats{gap:18px;margin-bottom:24px}html[data-v31-theme] button.stat.stat-link.total,html[data-v31-theme] button.stat.stat-link.processing,html[data-v31-theme] button.stat.stat-link.urgent,html[data-v31-theme] button.stat.stat-link.done{background:var(--glass);border:1px solid var(--edge);box-shadow:var(--shadow);color:var(--fg);min-height:170px;border-radius:28px;padding:20px;backdrop-filter:blur(20px) saturate(140%)}\nhtml[data-v31-theme] button.stat.stat-link.total{--kpi:#2679de}html[data-v31-theme] button.stat.stat-link.processing{--kpi:#ac6908}html[data-v31-theme] button.stat.stat-link.urgent{--kpi:#ce415c}html[data-v31-theme] button.stat.stat-link.done{--kpi:#13856a}\nhtml[data-v31-theme=dark] button.stat.stat-link.total{--kpi:#88bbff}html[data-v31-theme=dark] button.stat.stat-link.processing{--kpi:#ffca78}html[data-v31-theme=dark] button.stat.stat-link.urgent{--kpi:#ff91a5}html[data-v31-theme=dark] button.stat.stat-link.done{--kpi:#6de0bb}\nhtml[data-v31-theme] button.stat.stat-link .lbl{color:var(--fg);font-size:14px}html[data-v31-theme] button.stat.stat-link .num{color:var(--kpi);font-size:43px;font-weight:730;letter-spacing:-2px;margin-top:12px}html[data-v31-theme] button.stat.stat-link .hint{color:var(--soft);font-size:12px}html[data-v31-theme] .stat .stat-icon{color:var(--kpi);background:var(--glass-strong);border:1px solid var(--edge)}html[data-v31-theme] .stat .stat-watermark{color:var(--kpi);opacity:.08}\nhtml[data-v31-theme] .dashboard-layout{grid-template-columns:minmax(0,1.25fr) minmax(360px,1fr);gap:20px}html[data-v31-theme] .dashboard-main{min-height:300px}html[data-v31-theme] .panel{padding:23px;border-radius:28px}html[data-v31-theme] .panel h2{font-size:17px}html[data-v31-theme] .tbl td{font-size:13px}html[data-v31-theme] .empty{font-size:13px;padding:40px 18px}html[data-v31-theme] .modal{width:min(960px,100%);border-radius:30px;background:var(--glass-strong)}html[data-v31-theme] .modalbody{padding:24px}html[data-v31-theme] .btn{border-radius:15px;transition:transform .15s,box-shadow .15s}html[data-v31-theme] .btn:active{transform:scale(.98)}html[data-v31-theme] .mini-cal .day{min-height:35px;border-radius:11px}html[data-v31-theme] .content{animation:v31Enter .28s cubic-bezier(.2,.8,.2,1)}@keyframes v31Enter{from{opacity:.6;transform:translateY(7px)}to{opacity:1;transform:translateY(0)}}\n@media(max-width:1150px){html[data-v31-theme] .dashboard-layout{grid-template-columns:1fr}}@media(max-width:700px){html[data-v31-theme] .shell{padding:9px;gap:9px}html[data-v31-theme] .side{width:100%;min-height:0;position:static;padding:10px;border-radius:20px}html[data-v31-theme] .navbtn{font-size:11px;padding:9px}html[data-v31-theme] .topbar{padding:14px;border-radius:20px;min-height:0}html[data-v31-theme] .topbar h1{font-size:19px}html[data-v31-theme] .stats{gap:9px}html[data-v31-theme] button.stat.stat-link.total,html[data-v31-theme] button.stat.stat-link.processing,html[data-v31-theme] button.stat.stat-link.urgent,html[data-v31-theme] button.stat.stat-link.done{min-height:125px;padding:12px;border-radius:20px}html[data-v31-theme] button.stat.stat-link .num{font-size:32px}html[data-v31-theme] button.stat.stat-link .lbl{font-size:11px}html[data-v31-theme] .panel{padding:15px;border-radius:20px}html[data-v31-theme] .dashboard-main{min-height:220px}}\n\n\n/* Independent tinted glass surfaces, shared hover and keyboard feedback. */\nhtml[data-v31-theme] button.stat.stat-link.total{--tint:#d0e5ff;--lit:#8ec3ff;--rim:#80b6f0;--glow:#287de53d}\nhtml[data-v31-theme] button.stat.stat-link.processing{--tint:#ffebbf;--lit:#ffd078;--rim:#e6b15b;--glow:#db931b40}\nhtml[data-v31-theme] button.stat.stat-link.urgent{--tint:#ffdae2;--lit:#ff9eb1;--rim:#ee98ab;--glow:#e448693b}\nhtml[data-v31-theme] button.stat.stat-link.done{--tint:#cef5e3;--lit:#83e0b6;--rim:#7ac9a6;--glow:#1baf803b}\nhtml[data-v31-theme=dark] button.stat.stat-link.total{--tint:#203e67;--lit:#2b5e99;--rim:#548bd0;--glow:#4089eb42}\nhtml[data-v31-theme=dark] button.stat.stat-link.processing{--tint:#50391d;--lit:#76501f;--rim:#ae813d;--glow:#db931b35}\nhtml[data-v31-theme=dark] button.stat.stat-link.urgent{--tint:#51283b;--lit:#79354e;--rim:#c05d7a;--glow:#e4486940}\nhtml[data-v31-theme=dark] button.stat.stat-link.done{--tint:#17483f;--lit:#216957;--rim:#459e83;--glow:#1baf8040}\nhtml[data-v31-theme] button.stat.stat-link:is(.total,.processing,.urgent,.done){background:linear-gradient(145deg,var(--glass-strong),var(--tint) 70%);border-color:var(--rim);box-shadow:inset 0 2px 0 var(--edge),0 9px 23px var(--glow);transition:background .18s,box-shadow .18s,transform .18s,border-color .18s}\nhtml[data-v31-theme] button.stat.stat-link .stat-watermark{opacity:.18}\nhtml[data-v31-theme] button.stat.stat-link:is(.total,.processing,.urgent,.done):focus-visible{background:linear-gradient(145deg,var(--tint),var(--lit));outline:3px solid var(--kpi);outline-offset:3px}\nhtml[data-v31-theme] .dashboard-layout .panel{--panel-tint:#e5efff;--panel-hover:#c3ddff;--panel-rim:#9bc2f1;--panel-ink:#1456a6;background:linear-gradient(145deg,var(--glass-strong),var(--panel-tint));border-color:var(--panel-rim);transition:background .18s,border-color .18s,box-shadow .18s}\nhtml[data-v31-theme] .dashboard-side>.panel:first-child{--panel-tint:#fff0d5;--panel-hover:#ffe0a2;--panel-rim:#e8bf79;--panel-ink:#8b5100}\nhtml[data-v31-theme] .dashboard-side>.panel:last-child{--panel-tint:#d8f5f3;--panel-hover:#b1eae5;--panel-rim:#89cfc9;--panel-ink:#076e6a}\nhtml[data-v31-theme=dark] .dashboard-layout .panel{--panel-tint:#1c3456;--panel-hover:#294c78;--panel-rim:#496e9e;--panel-ink:#a6d0ff}\nhtml[data-v31-theme=dark] .dashboard-side>.panel:first-child{--panel-tint:#41301e;--panel-hover:#62451f;--panel-rim:#967040;--panel-ink:#ffcf83}\nhtml[data-v31-theme=dark] .dashboard-side>.panel:last-child{--panel-tint:#193e42;--panel-hover:#23575b;--panel-rim:#478786;--panel-ink:#9debe5}\nhtml[data-v31-theme] .dashboard-layout .panelhead h2{color:var(--panel-ink)}\nhtml[data-v31-theme] .dashboard-layout .panel:focus-within{border-color:var(--panel-ink)}\nhtml[data-v31-theme] .dashboard-layout :is(.panel-link,.titlelink,.mini-cal-tools button):focus-visible{outline:2px solid var(--accent);outline-offset:3px;border-radius:8px}\nhtml[data-v31-theme] .dashboard-layout .dash-due,html[data-v31-theme] .dashboard-layout .mini-event{border-radius:12px;transition:background .18s,box-shadow .18s;padding-inline:10px}\nhtml[data-v31-theme] .dashboard-layout :is(.dash-due,.mini-event):focus-within{background:var(--panel-hover)}\n@media(hover:hover) and (pointer:fine){\nhtml[data-v31-theme] button.stat.stat-link:is(.total,.processing,.urgent,.done):hover{background:linear-gradient(145deg,var(--tint),var(--lit));border-color:var(--kpi);box-shadow:inset 0 2px 0 var(--edge),0 14px 30px var(--glow);transform:translateY(-3px)}\nhtml[data-v31-theme] .dashboard-layout .panel:hover{background:linear-gradient(145deg,var(--glass-strong),var(--panel-hover));border-color:var(--panel-ink);box-shadow:var(--shadow),0 0 0 1px var(--panel-rim)}\nhtml[data-v31-theme] .dashboard-layout :is(.dash-due,.mini-event):hover{background:var(--panel-hover);box-shadow:inset 0 0 0 1px var(--panel-rim)}\nhtml[data-v31-theme] .dashboard-main .tbl tbody tr:hover>td{background:var(--panel-hover)}\nhtml[data-v31-theme] .dashboard-layout :is(.panel-link,.mini-cal-tools button):hover{background:#1766d0;color:white;border-radius:8px;text-decoration:none}\n}\nhtml[data-v31-theme] .mini-cal span.day:hover{background:transparent;color:inherit}\nhtml[data-v31-effects=off] button.stat.stat-link:is(.total,.processing,.urgent,.done):hover{transform:none}\n@media(prefers-reduced-motion:reduce){html[data-v31-theme] button.stat.stat-link:is(.total,.processing,.urgent,.done):hover{transform:none}}\n\nhtml[data-v31-theme] :focus-visible{outline:2px solid var(--accent);outline-offset:3px}\nhtml[data-v31-theme] #suggestions pre,html[data-v31-theme] #ocrResult pre{background:var(--field)!important;color:var(--fg);overflow-wrap:anywhere}\nhtml[data-v31-theme] #suggestions summary{color:var(--accent)!important}\nhtml[data-v31-theme] #suggestions input{accent-color:var(--accent)}\nhtml[data-v31-theme] #saveDoc:disabled{opacity:.65;cursor:wait;transform:none}\nhtml[data-v31-theme]{--glass-highlight:#ffffffc7;--glass-refract:#a3c7ff46;--glass-outline:#4a76bb3d;--glass-depth:#243d7027}\nhtml[data-v31-theme=dark]{--glass-highlight:#cce1ff2b;--glass-refract:#94beff24;--glass-outline:#a3c5f73f;--glass-depth:#030a1870}\nhtml[data-v31-theme] :is(.side,.topbar,.panel,.modal){\n  background:linear-gradient(145deg,var(--glass-highlight),transparent 42%),linear-gradient(325deg,var(--glass-refract),transparent 62%),var(--glass);\n  box-shadow:inset 0 1px 0 var(--glass-highlight),inset 0 -1px 0 var(--glass-outline),0 14px 34px -12px var(--glass-depth);\n  border-color:var(--glass-outline)\n}\nhtml[data-v31-theme] .modal{background:linear-gradient(150deg,var(--glass-highlight),transparent 58%),var(--glass-strong)}\nhtml[data-v31-theme] .panel{backdrop-filter:none;-webkit-backdrop-filter:none}\nhtml[data-v31-theme] button.stat.stat-link:is(.total,.processing,.urgent,.done){\n  position:relative;isolation:isolate;overflow:hidden;backdrop-filter:none;-webkit-backdrop-filter:none;\n  transition:transform 200ms cubic-bezier(.2,.82,.25,1),border-color 200ms ease;\n}\nhtml[data-v31-theme] button.stat.stat-link:is(.total,.processing,.urgent,.done)::after{\n  content:\"\";position:absolute;inset:0;z-index:-1;pointer-events:none;\n  background:radial-gradient(ellipse at 15% 0%,var(--glass-highlight),transparent 55%),linear-gradient(140deg,transparent 40%,var(--kpi));\n  opacity:0;transition:opacity 220ms ease-out;\n}\n@media(hover:hover) and (pointer:fine){\n  html[data-v31-theme] button.stat.stat-link:is(.total,.processing,.urgent,.done):hover{border-color:var(--kpi)}\n  html[data-v31-theme] button.stat.stat-link:is(.total,.processing,.urgent,.done):hover::after{opacity:.17}\n}\nhtml[data-v31-theme] button.stat.stat-link:is(.total,.processing,.urgent,.done):focus-visible::after{opacity:.17}\nhtml[data-v31-effects=off] button.stat.stat-link:is(.total,.processing,.urgent,.done)::after{display:none}\nhtml[data-v31-effects=off] .shell{background:var(--canvas)}\nhtml[data-v31-theme] :is(.btn,.navbtn,.v31-controls button){transition:background-color 180ms ease,color 180ms ease,transform 180ms cubic-bezier(.2,.75,.3,1)}\nhtml[data-v31-theme] .btn:enabled:active{transform:translateY(1px) scale(.98)}\nhtml[data-v31-theme] .btn.secondary:enabled:hover{background-color:var(--hover);color:var(--accent)}\nhtml[data-v31-theme] .modal .drop{background:var(--field);border-color:var(--accent);color:var(--accent)}\nhtml[data-v31-theme] .modal .drop:is(:hover,:focus-visible){background:var(--hover)}\nhtml[data-v31-theme] .modal .drop .small,\nhtml[data-v31-theme] .modal :is(input,textarea)::placeholder{color:var(--soft);opacity:1}\nbody:has(#modal.on){overflow:hidden}\n@media(min-width:1151px){\n  html[data-v31-theme] .dashboard-main .tbl{min-width:0}\n  html[data-v31-theme] .dashboard-main .tbl td{overflow-wrap:anywhere}\n  html[data-v31-theme] .dashboard-main .tbl td:nth-child(4){white-space:nowrap}\n}\nhtml[data-v31-theme][data-v31-effects=on] #modal.on .modal{animation:v31-dialog-enter 220ms cubic-bezier(.2,.75,.25,1) both}\n@keyframes v31-dialog-enter{from{opacity:0;transform:translateY(10px) scale(.985)}to{opacity:1;transform:none}}\n@media(prefers-reduced-motion:reduce){html[data-v31-theme] .shell{background:var(--canvas)}html[data-v31-theme] :is(.side,.panel,.card,.topbar,.stat){backdrop-filter:none!important;-webkit-backdrop-filter:none!important;background:var(--glass-strong)}}\n\n/* V3.1: visible input boundaries, especially in light mode. */\nhtml[data-v31-theme=light]{--form-rim:#778c9b;--evidence-bg:#eef5ff;--danger-ink:#a22639;--danger-bg:#fff0f2}\nhtml[data-v31-theme=dark]{--form-rim:rgba(168,197,255,.19);--evidence-bg:#1b304b;--danger-ink:#ffb8c6;--danger-bg:#462335}\nhtml[data-v31-theme] .modal .draft-due{border:1px solid var(--form-rim);border-radius:16px;background:var(--glass-strong);padding:16px;margin:12px 0;position:relative;box-shadow:0 3px 10px #173a6710}\nhtml[data-v31-theme] #inlineDues{counter-reset:v31-due}\nhtml[data-v31-theme] .draft-due::before{counter-increment:v31-due;content:'Mốc hạn ' counter(v31-due,decimal-leading-zero);display:block;font-size:13px;font-weight:750;color:var(--accent);margin-bottom:12px;padding:0 95px 10px 0;border-bottom:1px solid var(--form-rim)}\nhtml[data-v31-theme] .modal .draft-due [data-act=removeDraft]{position:absolute;top:10px;right:12px;color:var(--danger-ink);background:var(--danger-bg);border:1px solid var(--form-rim);border-radius:9px;min-height:29px}\nhtml[data-v31-theme=light] :is(.field input:not([type=checkbox]):not([type=radio]):not([type=file]),.field textarea,.field select,.search,.topsearch,.modal .candidate,.modal .draft-due){border:1px solid var(--form-rim)}\nhtml[data-v31-theme] .modal .draft-due textarea[id^=evidenceDue]{background:var(--evidence-bg);border:1px solid var(--form-rim);border-left:3px solid var(--accent);min-height:86px;padding:12px;line-height:1.55}\nhtml[data-v31-theme] :is(.field input,.field textarea,.field select,.search):hover{border-color:var(--accent)}\nhtml[data-v31-theme] :is(.field input,.field textarea,.field select,.search):focus{border-color:var(--accent);box-shadow:0 0 0 3px #2679de32;outline:none}\nhtml[data-v31-theme] .modal .draft-due [data-act=removeDraft]:hover{background:var(--danger-ink);color:var(--danger-bg)}\nhtml[data-v31-theme] .topsearch input{border:0;background:transparent;box-shadow:none!important}\nhtml[data-v31-theme] .v31-controls{display:flex;gap:6px;flex-wrap:wrap}\nhtml[data-v31-theme] .v31-controls button{white-space:nowrap}\nhtml[data-v31-theme] .v31-controls .btn{min-height:34px}\nhtml[data-v31-theme] .dashboard-main .tablewrap{max-width:100%}\nhtml[data-v31-theme=light] .dash-due.neutral .dash-due-info strong{color:#415b77}\nhtml[data-v31-theme=light] .dash-due.warn .dash-due-info strong{color:#8b5100}\nhtml[data-v31-theme=light] .dash-due.bad .dash-due-info strong{color:#a22639}\nhtml[data-v31-theme] .modalfoot{flex-wrap:wrap}\nhtml[data-v31-theme] .modal .drop{margin-top:10px}\nhtml[data-v31-theme] .modal .field input,html[data-v31-theme] .modal .field textarea,html[data-v31-theme] .modal .field select{min-width:0}\n@media(max-width:700px){html[data-v31-theme] .header-actions{width:100%;min-width:0}html[data-v31-theme] .v31-controls{width:auto}html[data-v31-theme] .topsearch{min-width:0}html[data-v31-theme] .modalbody{padding:14px}html[data-v31-theme] .modal{border-radius:20px}html[data-v31-theme] .draft-due .formgrid{grid-template-columns:1fr}html[data-v31-theme] .dashboard-side{grid-template-columns:minmax(0,1fr)}html[data-v31-theme] .dashboard-layout{grid-template-columns:minmax(0,1fr)}html[data-v31-theme] .stats{grid-template-columns:repeat(2,minmax(0,1fr))}}\nhtml[data-v31-effects=off] .navbtn:hover,html[data-v31-effects=off] .btn:active{transform:none}\n@media(prefers-reduced-motion:reduce){html[data-v31-theme] .navbtn:hover,html[data-v31-theme] .btn:active{transform:none}}\n\n";document.head.appendChild(el);

(function(){
  'use strict';
  var root=document.documentElement;
  var mq=window.matchMedia('(prefers-color-scheme: dark)');
  function get(key,def){try{return localStorage.getItem(key)||def;}catch(e){return def;}}
  function put(key,val){try{localStorage.setItem(key,val);}catch(e){}}
  var mode=get('v31-glass-theme','system'),effects=get('v31-glass-effects','on');
  if(['system','light','dark'].indexOf(mode)<0)mode='system';
  if(effects!=='off')effects='on';
  function apply(){
    root.dataset.v31Theme=mode==='system'?(mq.matches?'dark':'light'):mode;
    root.dataset.v31Effects=effects;
    var b=document.getElementById('v31Theme');
    if(b)b.textContent='Giao diện: '+({system:'Hệ thống',light:'Sáng',dark:'Tối'}[mode]);
    var f=document.getElementById('v31Effects');
    if(f){f.textContent='Hiệu ứng: '+(effects==='off'?'Giảm':'Bật');f.setAttribute('aria-pressed',String(effects==='off'));}
  }
  function mount(){
    var host=document.querySelector('.header-actions');
    if(!host||host.querySelector('#v31Theme'))return;
    var wrap=document.createElement('div');wrap.className='v31-controls';
    var b=document.createElement('button');b.type='button';b.className='btn secondary';b.id='v31Theme';b.title='V3.1.0 Liquid Glass – chuyển chế độ giao diện';
    b.addEventListener('click',function(){mode=({system:'light',light:'dark',dark:'system'})[mode];put('v31-glass-theme',mode);apply();});
    var f=document.createElement('button');f.type='button';f.className='btn secondary';f.id='v31Effects';
    f.addEventListener('click',function(){effects=effects==='off'?'on':'off';put('v31-glass-effects',effects);apply();});
    wrap.append(b,f);host.prepend(wrap);apply();
  }
  apply();
  if(mq.addEventListener)mq.addEventListener('change',apply);else if(mq.addListener)mq.addListener(apply);
  function init(){mount();new MutationObserver(mount).observe(document.body,{childList:true,subtree:true});}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();

})();

;(function(){var el=document.createElement('span');el.className='today-head';el.id='v31OcrVersion';el.textContent='SmartOCR V3.1.2';var host=document.querySelector('.header-actions');if(host)host.prepend(el);})();

;(function(){var el=document.createElement("style");el.id="v311-layout";el.textContent="html[data-v31-theme] .v311-stats{grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;margin-bottom:18px}\nhtml[data-v31-theme] .v311-stats button.stat.stat-link:is(.total,.processing,.urgent,.done){min-height:106px;padding:11px 12px;border-radius:22px}\nhtml[data-v31-theme] .v311-stats .stat .stat-top{gap:8px}html[data-v31-theme] .v311-stats .stat .stat-icon{width:31px;height:31px}html[data-v31-theme] .v311-stats .stat-icon .ico{width:18px;height:18px}\nhtml[data-v31-theme] .v311-stats button.stat.stat-link .lbl{font-size:12px}html[data-v31-theme] .v311-stats button.stat.stat-link .num{font-size:32px;margin-top:7px}html[data-v31-theme] .v311-stats button.stat.stat-link .hint{font-size:11px;margin-top:3px}\nhtml[data-v31-theme] .v311-stats .stat-watermark .ico{width:54px;height:54px}html[data-v31-theme] .v311-stats [aria-pressed=true]{outline:2px solid var(--kpi);outline-offset:2px}\nhtml[data-v31-theme] .dashboard-layout.v311-layout{grid-template-columns:minmax(0,1fr);gap:17px}\nhtml[data-v31-theme] .dashboard-layout .v311-docs{min-height:0;padding:18px 22px}html[data-v31-theme] .v311-docs .tbl{width:100%;min-width:660px;table-layout:fixed}\nhtml[data-v31-theme] .v311-docs .tbl th{padding:9px 10px}html[data-v31-theme] .v311-docs .tbl td{padding:7px 10px;font-size:13px;vertical-align:middle}html[data-v31-theme] .v311-docs .tbl td:nth-child(3){white-space:nowrap}html[data-v31-theme] .v311-docs .tbl td:nth-child(4){white-space:normal}\nhtml[data-v31-theme] .v311-subject{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;text-align:left;line-height:1.35;width:100%;font-size:13px} .v311-clamp{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.v311-count{font-weight:400;font-size:12px}.v311-tools{display:flex;align-items:center;gap:9px;flex-wrap:wrap}.v311-page{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:12px;font-size:12px}.v311-page select{background:var(--field);color:var(--fg);border:1px solid var(--edge);border-radius:8px;padding:5px}\nhtml[data-v31-theme] .v311-bottom{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:17px}html[data-v31-theme] .dashboard-layout .v311-bottom>.v311-calendar{--panel-tint:#d8f5f3;--panel-hover:#b1eae5;--panel-rim:#89cfc9;--panel-ink:#076e6a}html[data-v31-theme=dark] .dashboard-layout .v311-bottom>.v311-calendar{--panel-tint:#193e42;--panel-hover:#23575b;--panel-rim:#478786;--panel-ink:#9debe5}html[data-v31-theme] .dashboard-layout .v311-bottom>.v311-today{--panel-tint:#fff0d5;--panel-hover:#ffe0a2;--panel-rim:#e8bf79;--panel-ink:#8b5100}html[data-v31-theme=dark] .dashboard-layout .v311-bottom>.v311-today{--panel-tint:#41301e;--panel-hover:#62451f;--panel-rim:#967040;--panel-ink:#ffcf83}\nhtml[data-v31-theme] .v311-today .dash-due-list{max-height:300px;overflow:auto}html[data-v31-theme] .v311-today .dash-due-info small .panel-link{font-size:11px;padding:0}html[data-v31-theme] .v311-intake .modal{width:min(1460px,96vw);max-width:96vw}html[data-v31-theme] .v311-form-split{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:24px;align-items:start}html[data-v31-theme] .v311-form-split h3{margin:0 0 12px;font-size:16px;color:var(--accent)}html[data-v31-theme] .v311-import,html[data-v31-theme] .v311-meta{min-width:0}html[data-v31-theme] .v311-import .field{margin-top:15px}html[data-v31-theme] .v311-import textarea{min-height:320px;resize:vertical;width:100%;line-height:1.5}html[data-v31-theme] .v311-meta{border-left:1px solid var(--edge);padding-left:22px}html[data-v31-theme] .v311-intake .modalbody{max-height:calc(92vh - 140px);overflow:auto}\n@media(max-width:1150px){html[data-v31-theme] .v311-stats{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:850px){html[data-v31-theme] .v311-bottom{grid-template-columns:1fr}html[data-v31-theme] .v311-form-split{grid-template-columns:1fr}html[data-v31-theme] .v311-meta{border-left:0;padding-left:0}}@media(max-width:700px){html[data-v31-theme] .v311-stats{grid-template-columns:repeat(2,minmax(0,1fr))}html[data-v31-theme] .v311-docs{padding:12px!important}html[data-v31-theme] .v311-import textarea{min-height:180px}}\n\nhtml[data-v31-theme] .v311-stats button.stat.stat-link .lbl{line-height:1.3}html[data-v31-theme] .v311-stats button.stat.stat-link .hint{line-height:1.3}html[data-v31-theme] .v311-docs td:first-child{overflow-wrap:anywhere}html[data-v31-theme] .v311-review button[aria-pressed=true]{outline:2px solid var(--accent)}";document.head.appendChild(el);var label=document.getElementById("v31OcrVersion");if(label)label.textContent="V3.1.2 · SmartOCR";})();
