const extensions = ['.html', '.htm'];
function supports(name) {
  return typeof name === 'string' && extensions.some((ext) => name.toLowerCase().endsWith(ext));
}
module.exports = {
  extensions,
  supports,
  maxItems: 128,
  maxURL: 2048,
  open: 'open_web_page',
  assets: 'page_assets',
  review: 'review_web_page'
};
