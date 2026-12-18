/**
 * In-place LU Decomposition with Partial Pivoting on a Float64Array matrix (row-major, n x n).
 * Returns false if matrix is singular.
 */
export function luFactorize(A: Float64Array, n: number, pivots: Int32Array): boolean {
  for (let i = 0; i < n; i++) {
    pivots[i] = i;
  }

  for (let k = 0; k < n; k++) {
    // Find pivot row
    let maxVal = Math.abs(A[k * n + k]);
    let pivotRow = k;
    for (let i = k + 1; i < n; i++) {
      const val = Math.abs(A[i * n + k]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = i;
      }
    }

    if (maxVal < 1e-18) {
      return false;
    }

    // Swap rows k and pivotRow
    if (pivotRow !== k) {
      const rowK = k * n;
      const rowP = pivotRow * n;
      for (let j = 0; j < n; j++) {
        const tmp = A[rowK + j];
        A[rowK + j] = A[rowP + j];
        A[rowP + j] = tmp;
      }
      const tmpPiv = pivots[k];
      pivots[k] = pivots[pivotRow];
      pivots[pivotRow] = tmpPiv;
    }

    const rowK = k * n;
    const invDiag = 1.0 / A[rowK + k];

    // Eliminate rows below k
    for (let i = k + 1; i < n; i++) {
      const rowI = i * n;
      const factor = A[rowI + k] * invDiag;
      A[rowI + k] = factor; // Store L factor in lower triangle
      if (factor !== 0) {
        for (let j = k + 1; j < n; j++) {
          A[rowI + j] -= factor * A[rowK + j];
        }
      }
    }
  }

  return true;
}

/**
 * Solves (L * U) * x = P * b using pre-factorized LU and pivots.
 * Zero heap allocation.
 */
export function luSolve(
  LU: Float64Array,
  pivots: Int32Array,
  b: Float64Array,
  x: Float64Array,
  n: number
): void {
  // Apply permutation and forward substitution (L * y = P * b)
  for (let i = 0; i < n; i++) {
    let sum = b[pivots[i]];
    const rowI = i * n;
    for (let j = 0; j < i; j++) {
      sum -= LU[rowI + j] * x[j];
    }
    x[i] = sum;
  }

  // Backward substitution (U * x = y)
  for (let i = n - 1; i >= 0; i--) {
    let sum = x[i];
    const rowI = i * n;
    for (let j = i + 1; j < n; j++) {
      sum -= LU[rowI + j] * x[j];
    }
    x[i] = sum / LU[rowI + i];
  }
}
