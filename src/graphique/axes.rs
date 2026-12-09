//! Échelles linéaires et graduations aux valeurs rondes (1, 2, 5 × 10ⁿ), REQ-270.

/// Axe linéaire : bornes arrondies au pas rond, pas entre deux graduations.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Axe {
    pub min: f64,
    pub max: f64,
    pub pas: f64,
}

/// Pas rond (1, 2 ou 5 × 10ⁿ) qui donne à peu près `cible` graduations sur `etendue`.
pub fn pas_rond(etendue: f64, cible: usize) -> f64 {
    let brut = etendue / cible.max(1) as f64;
    let puissance = 10f64.powf(brut.log10().floor());
    let m = brut / puissance;
    let base = if m < 1.5 {
        1.0
    } else if m < 3.0 {
        2.0
    } else if m < 7.0 {
        5.0
    } else {
        10.0
    };
    base * puissance
}

impl Axe {
    /// Axe qui couvre `min..max`, avec environ `cible` graduations.
    pub fn nouveau(min: f64, max: f64, cible: usize) -> Axe {
        let (min, max) = if !min.is_finite() || !max.is_finite() || min > max {
            (0.0, 1.0)
        } else if min == max {
            (min - 1.0, max + 1.0)
        } else {
            (min, max)
        };
        let pas = pas_rond(max - min, cible);
        Axe {
            min: (min / pas + 1e-9).floor() * pas,
            max: (max / pas - 1e-9).ceil() * pas,
            pas,
        }
    }

    /// Valeurs des graduations, de `min` à `max`.
    pub fn graduations(&self) -> Vec<f64> {
        let debut = (self.min / self.pas).round() as i64;
        let fin = (self.max / self.pas).round() as i64;
        (debut..=fin).map(|k| k as f64 * self.pas).collect()
    }

    /// Position de `v` entre `a` (pour `min`) et `b` (pour `max`).
    pub fn position(&self, v: f64, a: f64, b: f64) -> f64 {
        a + (v - self.min) / (self.max - self.min) * (b - a)
    }

    /// Texte d'une graduation : autant de décimales que le pas en demande.
    pub fn etiquette(&self, v: f64) -> String {
        let decimales = (-self.pas.log10().floor()).max(0.0) as usize;
        let t = format!("{v:.decimales$}");
        if t.trim_start_matches('-')
            .chars()
            .all(|c| c == '0' || c == '.')
        {
            t.trim_start_matches('-').to_string()
        } else {
            t
        }
    }
}

/// Nombre écrit court (4 chiffres significatifs au plus) pour les bornes de classes.
pub fn nombre_court(v: f64) -> String {
    if v == 0.0 {
        return "0".into();
    }
    let decimales = (3 - v.abs().log10().floor() as i32).clamp(0, 12) as usize;
    let t = format!("{v:.decimales$}");
    if t.contains('.') {
        t.trim_end_matches('0').trim_end_matches('.').to_string()
    } else {
        t
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pas_ronds() {
        assert_eq!(pas_rond(100.0, 5), 20.0);
        assert_eq!(pas_rond(10.0, 5), 2.0);
        assert_eq!(pas_rond(1.0, 5), 0.2);
        assert_eq!(pas_rond(50.0, 10), 5.0);
        assert_eq!(pas_rond(1000.0, 4), 200.0);
    }

    #[test]
    fn graduations_rondes_qui_couvrent_les_bornes() {
        let a = Axe::nouveau(8.0, 20.0, 6);
        assert_eq!((a.min, a.max, a.pas), (8.0, 20.0, 2.0));
        assert_eq!(
            a.graduations(),
            vec![8.0, 10.0, 12.0, 14.0, 16.0, 18.0, 20.0]
        );
        let b = Axe::nouveau(0.3, 9.1, 5);
        assert!(b.min <= 0.3 && b.max >= 9.1);
        assert_eq!(b.graduations().first(), Some(&0.0));
    }

    #[test]
    fn bornes_egales_ou_invalides() {
        let a = Axe::nouveau(3.0, 3.0, 5);
        assert!(a.min < 3.0 && a.max > 3.0);
        assert_eq!(Axe::nouveau(f64::NAN, 1.0, 5).max, 1.0);
        assert_eq!(Axe::nouveau(5.0, 1.0, 5).min, 0.0);
    }

    #[test]
    fn position_lineaire() {
        let a = Axe::nouveau(0.0, 10.0, 5);
        assert_eq!(a.position(0.0, 100.0, 200.0), 100.0);
        assert_eq!(a.position(10.0, 100.0, 200.0), 200.0);
        assert_eq!(a.position(5.0, 200.0, 100.0), 150.0);
    }

    #[test]
    fn etiquettes_sans_bruit_decimal() {
        let a = Axe::nouveau(0.0, 1.0, 5);
        let e: Vec<String> = a.graduations().iter().map(|v| a.etiquette(*v)).collect();
        assert_eq!(e, ["0.0", "0.2", "0.4", "0.6", "0.8", "1.0"]);
        let b = Axe::nouveau(-10.0, 10.0, 4);
        assert_eq!(b.etiquette(-0.0), "0");
        assert_eq!(b.etiquette(-5.0), "-5");
    }

    #[test]
    fn nombres_courts() {
        assert_eq!(nombre_court(0.0), "0");
        assert_eq!(nombre_court(2.5), "2.5");
        assert_eq!(nombre_court(1.0 / 3.0), "0.3333");
        assert_eq!(nombre_court(12345.0), "12345");
    }
}
