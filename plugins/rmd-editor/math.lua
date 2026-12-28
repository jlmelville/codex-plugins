-- Only change display math in Pandoc's temporary document.
function Math(eq)
  if eq.mathtype ~= "DisplayMath" or not eq.text:find([[\\]], 1, true) then return end
  -- A space before a row length makes Pandoc print it as part of the equation.
  eq.text = eq.text:gsub([[(\\)%s+(%[[%+%-]?[%d.]+%a+%])]], "%1%2")
  -- Pandoc needs an environment for bare row breaks.
  if not eq.text:find([[\begin]], 1, true) then
    eq.text = [[\begin{gathered}]] .. eq.text .. [[\end{gathered}]]
  end
  return eq
end
