# Distances 0.2.0

## Changes

* The new default metric is **Euclidean** distance.
* Use `metric = "cosine"` for comparisons that ignore vector length.
* Missing coordinates now produce an error.

## Example

The distance from the origin to $(3, 4)$ is $\sqrt{3^2+4^2}=5$.

| Point | Distance |
|-------|---------:|
| (3, 4) | 5 |
| (0, 1) | 1 |

```r
sqrt(sum(c(3, 4)^2))
```
