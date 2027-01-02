-- Display verbatim HTML in notebook prose as text, including standalone blocks.
function RawInline(el)
  return pandoc.Str(el.text)
end

function RawBlock(el)
  return pandoc.Para({pandoc.Str(el.text)})
end
