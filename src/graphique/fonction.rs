//! Fonctions de `x` des séries (REQ-271, DEC-166) : analyse par descente récursive.
//! Nombres (`.` décimal), `x`, `pi`, `e`, `+ - * / ^` (`^` associatif à droite, moins
//! unaire), parenthèses et onze fonctions usuelles.

#[derive(Debug, Clone, PartialEq)]
pub enum ErreurFonction {
    /// Syntaxe illisible : position du caractère (1-based).
    Illisible(usize),
    /// Nom de fonction inconnu.
    Inconnue(String),
}

#[derive(Debug, Clone)]
pub enum Expr {
    Nombre(f64),
    X,
    Neg(Box<Expr>),
    Op(char, Box<Expr>, Box<Expr>),
    Appel(Fonction, Box<Expr>),
}

type Fonction = fn(f64) -> f64;

const FONCTIONS: [(&str, Fonction); 11] = [
    ("sin", f64::sin),
    ("cos", f64::cos),
    ("tan", f64::tan),
    ("asin", f64::asin),
    ("acos", f64::acos),
    ("atan", f64::atan),
    ("sqrt", f64::sqrt),
    ("abs", f64::abs),
    ("exp", f64::exp),
    ("ln", f64::ln),
    ("log", f64::log10),
];

impl Expr {
    pub fn evaluer(&self, x: f64) -> f64 {
        match self {
            Expr::Nombre(n) => *n,
            Expr::X => x,
            Expr::Neg(e) => -e.evaluer(x),
            Expr::Op(op, a, b) => {
                let (a, b) = (a.evaluer(x), b.evaluer(x));
                match op {
                    '+' => a + b,
                    '-' => a - b,
                    '*' => a * b,
                    '/' => a / b,
                    _ => a.powf(b),
                }
            }
            Expr::Appel(f, e) => f(e.evaluer(x)),
        }
    }
}

/// Imbrication maximale (parenthèses, moins unaires) : au-delà, texte illisible.
const PROFONDEUR_MAX: usize = 100;

/// Noms des fonctions, pour les messages d'erreur.
pub fn noms() -> String {
    FONCTIONS.map(|(n, _)| n).join(", ")
}

struct Lecteur {
    c: Vec<char>,
    i: usize,
    profondeur: usize,
}

impl Lecteur {
    fn espaces(&mut self) {
        while self.c.get(self.i).is_some_and(|c| c.is_whitespace()) {
            self.i += 1;
        }
    }

    fn pos(&self) -> ErreurFonction {
        ErreurFonction::Illisible(self.i + 1)
    }

    fn voir(&mut self) -> Option<char> {
        self.espaces();
        self.c.get(self.i).copied()
    }

    /// Entre dans un niveau d'imbrication, refusé au-delà de `PROFONDEUR_MAX`.
    fn descendre<T>(
        &mut self,
        f: impl FnOnce(&mut Self) -> Result<T, ErreurFonction>,
    ) -> Result<T, ErreurFonction> {
        if self.profondeur >= PROFONDEUR_MAX {
            return Err(self.pos());
        }
        self.profondeur += 1;
        let r = f(self);
        self.profondeur -= 1;
        r
    }

    fn somme(&mut self) -> Result<Expr, ErreurFonction> {
        let mut e = self.produit()?;
        while let Some(op @ ('+' | '-')) = self.voir() {
            self.i += 1;
            e = Expr::Op(op, e.into(), self.produit()?.into());
        }
        Ok(e)
    }

    fn produit(&mut self) -> Result<Expr, ErreurFonction> {
        let mut e = self.unaire()?;
        while let Some(op @ ('*' | '/')) = self.voir() {
            self.i += 1;
            e = Expr::Op(op, e.into(), self.unaire()?.into());
        }
        Ok(e)
    }

    fn unaire(&mut self) -> Result<Expr, ErreurFonction> {
        if self.voir() == Some('-') {
            self.i += 1;
            return Ok(Expr::Neg(self.descendre(Self::unaire)?.into()));
        }
        let base = self.atome()?;
        if self.voir() == Some('^') {
            self.i += 1;
            return Ok(Expr::Op(
                '^',
                base.into(),
                self.descendre(Self::unaire)?.into(),
            ));
        }
        Ok(base)
    }

    fn atome(&mut self) -> Result<Expr, ErreurFonction> {
        match self.voir() {
            Some('(') => {
                self.i += 1;
                let e = self.descendre(Self::somme)?;
                if self.voir() != Some(')') {
                    return Err(self.pos());
                }
                self.i += 1;
                Ok(e)
            }
            Some(c) if c.is_ascii_digit() || c == '.' => {
                let debut = self.i;
                while self
                    .c
                    .get(self.i)
                    .is_some_and(|c| c.is_ascii_digit() || *c == '.')
                {
                    self.i += 1;
                }
                let texte: String = self.c[debut..self.i].iter().collect();
                texte
                    .parse()
                    .map(Expr::Nombre)
                    .map_err(|_| ErreurFonction::Illisible(debut + 1))
            }
            Some(c) if c.is_alphabetic() => {
                let debut = self.i;
                while self.c.get(self.i).is_some_and(|c| c.is_alphanumeric()) {
                    self.i += 1;
                }
                let nom: String = self.c[debut..self.i].iter().collect();
                if self.voir() == Some('(') {
                    let Some((_, f)) = FONCTIONS.iter().find(|(n, _)| *n == nom) else {
                        return Err(ErreurFonction::Inconnue(nom));
                    };
                    self.i += 1;
                    let e = self.descendre(Self::somme)?;
                    if self.voir() != Some(')') {
                        return Err(self.pos());
                    }
                    self.i += 1;
                    return Ok(Expr::Appel(*f, e.into()));
                }
                match nom.as_str() {
                    "x" => Ok(Expr::X),
                    "pi" => Ok(Expr::Nombre(std::f64::consts::PI)),
                    "e" => Ok(Expr::Nombre(std::f64::consts::E)),
                    _ => Err(ErreurFonction::Illisible(debut + 1)),
                }
            }
            _ => Err(self.pos()),
        }
    }
}

pub fn analyser(texte: &str) -> Result<Expr, ErreurFonction> {
    let mut l = Lecteur {
        c: texte.chars().collect(),
        i: 0,
        profondeur: 0,
    };
    let e = l.somme()?;
    if l.voir().is_some() {
        return Err(l.pos());
    }
    Ok(e)
}

/// `n` points également répartis de `de` à `a` inclus : (abscisses, ordonnées) ; un
/// résultat non fini laisse un trou.
pub fn echantillonner(e: &Expr, de: f64, a: f64, n: usize) -> (Vec<f64>, Vec<Option<f64>>) {
    let xs: Vec<f64> = (0..n)
        .map(|i| de + (a - de) * i as f64 / (n - 1) as f64)
        .collect();
    let ys = xs
        .iter()
        .map(|x| Some(e.evaluer(*x)).filter(|y| y.is_finite()))
        .collect();
    (xs, ys)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn val(t: &str, x: f64) -> f64 {
        analyser(t).unwrap().evaluer(x)
    }

    #[test]
    fn req271_ac3_priorites_et_fonctions() {
        assert_eq!(val("1+2*3", 0.0), 7.0);
        assert_eq!(val("2^3^2", 0.0), 512.0);
        assert_eq!(val("-x^2", 3.0), -9.0);
        assert_eq!(val("2^-1", 0.0), 0.5);
        assert_eq!(val("(1+2)*x - .5", 2.0), 5.5);
        assert!((val("sin(pi/2)+log(100)+ln(e)", 0.0) - 4.0).abs() < 1e-12);
        assert_eq!(val(" sqrt( abs(x) ) ", -16.0), 4.0);
        for (nom, _) in FONCTIONS {
            assert!(analyser(&format!("{nom}(x)")).is_ok(), "{nom}");
        }
    }

    #[test]
    fn req271_ac4_imbrication_trop_profonde_refusee() {
        let e = analyser(&format!("{}x{}", "(".repeat(100_000), ")".repeat(100_000)));
        assert!(matches!(e, Err(ErreurFonction::Illisible(_))));
        assert!(matches!(
            analyser(&format!("{}x", "-".repeat(100_000))),
            Err(ErreurFonction::Illisible(_))
        ));
        assert!(matches!(
            analyser(&format!("{}x", "2^".repeat(100_000))),
            Err(ErreurFonction::Illisible(_))
        ));
        assert!(analyser(&format!("{}x{}", "(".repeat(50), ")".repeat(50))).is_ok());
    }

    #[test]
    fn req271_ac4_erreurs_position_et_nom() {
        assert_eq!(analyser("sin(").unwrap_err(), ErreurFonction::Illisible(5));
        assert_eq!(
            analyser("foo(x)").unwrap_err(),
            ErreurFonction::Inconnue("foo".into())
        );
        assert_eq!(analyser("1+*2").unwrap_err(), ErreurFonction::Illisible(3));
        assert_eq!(analyser("x)").unwrap_err(), ErreurFonction::Illisible(2));
        assert_eq!(analyser("1.2.3").unwrap_err(), ErreurFonction::Illisible(1));
        assert_eq!(analyser("y").unwrap_err(), ErreurFonction::Illisible(1));
        assert_eq!(analyser("").unwrap_err(), ErreurFonction::Illisible(1));
    }
}
