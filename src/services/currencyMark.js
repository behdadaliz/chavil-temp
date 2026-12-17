// The Persian 'تومان' currency mark.
//
// These are real Vazirmatn glyph outlines, shaped with Arabic OpenType layout at
// build time and flattened to a single path. It is deliberately NOT SVG <text>:
// iOS Safari applies no Arabic shaping or bidi reordering inside SVG text, which
// would render the word unjoined and in reverse order.
//
// It is a designed mark, not the word in a heavier font: cut at weight 900,
// condensed horizontally, and set on a tapered rule that runs its full width.
// The rule is part of the same path, so the whole mark is one <symbol>.
const TOMAN_VIEWBOX = '0 0 209.2 124';
const TOMAN_PATH = 'M29.3 22.8L20.6 32.3L29.3 41.9L38.1 32.3ZM29.9 79Q23.5 79 19.7 76.6Q16 74.2 14.5 70.1Q12.9 66.1 12.9 61.3Q12.9 56.9 14.1 51.6Q15.4 46.4 17.1 40.9L4.9 35.8Q2.5 42.5 1.3 49.2Q0 55.8 0 62.1Q0 71.4 3.3 78.8Q6.5 86.1 13.2 90.4Q19.8 94.6 29.9 94.6Q39.8 94.6 46.6 90.6Q53.4 86.5 56.9 79Q60.5 71.5 60.5 61.1Q60.5 54.2 59.4 47.6Q58.3 41.1 55.5 33.2L42.1 38.6Q44.3 44.3 45.9 50.1Q47.6 55.9 47.6 61.4Q47.6 66.5 45.9 70.5Q44.3 74.4 40.4 76.7Q36.5 79 29.9 79ZM67.7 0L67.7 47.9Q67.7 59.9 72.6 65.9Q77.5 72 88.3 72L89.5 72L89.5 56.1L88.3 56.1Q83.8 56.1 82.5 53.8Q81.3 51.5 81.3 46.4L81.3 0ZM116.6 44.2Q119.6 44.2 121.4 46.3Q123.1 48.5 123.1 51.4Q123.1 53.7 122.2 55.6Q121.2 57.6 118.9 57.6Q117.9 57.6 116.6 57.2Q115.3 56.9 113.6 55.9Q112.6 55.3 111.4 54.4Q110.2 53.4 108.9 52.2Q109.6 50.6 110.6 48.7Q111.7 46.9 113.2 45.5Q114.7 44.2 116.6 44.2ZM118.8 73.2Q124.6 73.2 128.3 70.3Q132.1 67.4 133.9 62.5Q135.8 57.5 135.8 51.4Q135.8 45.5 133.4 40.4Q131 35.4 126.6 32.2Q122.2 29.1 116.1 29.1Q111.9 29.1 108.7 31.1Q105.5 33 103 36.1Q100.6 39.2 98.7 42.6Q96.7 46.1 95 49.2Q93.2 52.3 91.5 54.2Q89.7 56.1 87.5 56.1L85.7 56.1L85.7 72L87.8 72Q91.4 72 93.8 71.1Q96.1 70.2 97.9 68.7Q99.6 67.2 101.3 65.5Q104 67.6 106.8 69.3Q109.6 71.1 112.6 72.1Q115.5 73.2 118.8 73.2ZM160 28.7Q155.3 28.7 151.9 31.1Q148.4 33.4 146.2 37.2Q143.9 40.9 142.9 45.1Q141.8 49.4 141.8 53.2Q141.8 63.2 146.9 67.6Q152 72 161.6 72L165.4 72Q164.2 75.1 160.7 77.6Q157.1 80.2 152 82.1Q147 84 141.3 85.3L146.3 100Q155.2 98.1 161.8 94.7Q168.3 91.2 172.6 85.7Q176.9 80.1 178.8 72L182.9 72L182.9 56.1L179.8 56.1Q179.3 51 177.9 46.1Q176.5 41.2 174.1 37.2Q171.7 33.3 168.2 31Q164.7 28.7 160 28.7ZM161.6 56.1Q158.6 56.1 156.5 55.6Q154.4 55.1 154.4 52.6Q154.4 50.9 155 49Q155.5 47.1 156.7 45.7Q157.9 44.3 159.9 44.3Q161.8 44.3 163.1 45.5Q164.4 46.7 165.2 48.6Q166.1 50.5 166.5 52.5Q167 54.5 167.2 56.1ZM180 56.1L180 72L183.3 72L183.3 56.1ZM200.9 4.6L192.6 13.6L200.9 22.7L209.2 13.6ZM184.9 4.6L176.7 13.6L184.9 22.7L193.3 13.6ZM189.5 72Q196.7 72 200.7 68.8Q204.8 65.6 206.5 60Q208.2 54.5 208.2 47.5Q208.2 43.1 207.7 38.2Q207.1 33.4 206.2 28.4L193 32.1Q193.9 36.1 194.7 40.3Q195.5 44.5 195.5 48Q195.5 51.5 194.2 53.8Q193 56.1 189.6 56.1L182.1 56.1L182.1 72ZM0 119 Q12.6 114 37.7 114 L171.6 114 Q196.7 114 209.2 119 Q196.7 124 171.6 124 L37.7 124 Q12.6 124 0 119 Z';

/**
 * Emitted once per document. Every price then references it with <use>, so the
 * ~2KB of path data is paid once per page rather than once per price.
 */
function currencySprite() {
  return `<svg class="cv-sprite" width="0" height="0" aria-hidden="true" focusable="false"><defs><symbol id="tomanMark" viewBox="${TOMAN_VIEWBOX}"><path d="${TOMAN_PATH}"/></symbol></defs></svg>`;
}

/**
 * The mark itself, announced as an image so a screen reader says "تومان".
 * The sibling visually-hidden text is aria-hidden and exists only so the price
 * still copies as text; between them the price is both readable and copyable,
 * and neither is announced twice.
 */
function tomanMark() {
  return `<svg class="toman-mark" viewBox="${TOMAN_VIEWBOX}" role="img" aria-label="تومان" focusable="false"><use href="#tomanMark"/></svg>`;
}

module.exports = { currencySprite, tomanMark, TOMAN_VIEWBOX, TOMAN_PATH };
