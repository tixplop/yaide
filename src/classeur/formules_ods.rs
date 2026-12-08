//! Traduction des formules entre OpenFormula (`of:=SUM([.B2:.B3])`) et la syntaxe d'Excel (`=SUM(B2:B3)`), REQ-263, DEC-163.

/// Une formule OpenFormula en formule Excel ; `None` si elle n'est pas lue.
pub fn of_vers_xlsx(of: &str) -> Option<String> {
    let corps = of.strip_prefix("of:=")?;
    let c: Vec<char> = corps.chars().collect();
    let mut sortie = String::from("=");
    let mut i = 0;
    while i < c.len() {
        match c[i] {
            '"' => i = copier_texte(&c, i, &mut sortie)?,
            '[' => {
                let fin = c[i..].iter().position(|&x| x == ']')? + i;
                sortie.push_str(&reference_of(&c[i + 1..fin])?);
                i = fin + 1;
            }
            ';' => {
                sortie.push(',');
                i += 1;
            }
            x => {
                sortie.push(x);
                i += 1;
            }
        }
    }
    Some(sortie)
}

/// Comme `of_vers_xlsx`, mais une formule non lue garde son texte après `:=`, pour que le moteur l'affiche en `#ERROR!`.
pub fn of_vers_xlsx_ou_brut(of: &str) -> String {
    of_vers_xlsx(of).unwrap_or_else(|| format!("={}", of.split_once(":=").map_or(of, |(_, f)| f)))
}

/// Copie le texte entre guillemets qui commence en `i` ; rend l'indice qui suit.
fn copier_texte(c: &[char], mut i: usize, sortie: &mut String) -> Option<usize> {
    sortie.push('"');
    i += 1;
    loop {
        let x = *c.get(i)?;
        sortie.push(x);
        i += 1;
        if x == '"' {
            if c.get(i) == Some(&'"') {
                sortie.push('"');
                i += 1;
            } else {
                return Some(i);
            }
        }
    }
}

/// Une référence sans ses crochets : `.B2`, `.B2:.B3`, `$Notes.A1`, `$'Mes notes'.A1:.B2`.
fn reference_of(c: &[char]) -> Option<String> {
    let mut sortie = String::new();
    let mut i = 0;
    let mut feuille_gardee = String::new();
    for partie in 0..2 {
        let mut feuille = String::new();
        if c.get(i) == Some(&'$') && c.get(i + 1).is_some_and(|&x| x != '.') {
            i += 1;
        }
        if c.get(i) == Some(&'\'') {
            feuille.push('\'');
            i += 1;
            loop {
                let x = *c.get(i)?;
                feuille.push(x);
                i += 1;
                if x == '\'' {
                    if c.get(i) == Some(&'\'') {
                        feuille.push('\'');
                        i += 1;
                    } else {
                        break;
                    }
                }
            }
        } else {
            while c.get(i).is_some_and(|&x| x != '.') {
                feuille.push(c[i]);
                i += 1;
            }
            if feuille.chars().any(|x| !(x.is_alphanumeric() || x == '_'))
                || feuille.starts_with(|x: char| x.is_ascii_digit())
                || cellule_valide(&feuille)
            {
                feuille = format!("'{feuille}'");
            }
        }
        if c.get(i) != Some(&'.') {
            return None;
        }
        i += 1;
        let debut = i;
        while c.get(i).is_some_and(|&x| x != ':') {
            i += 1;
        }
        let cellule: String = c[debut..i].iter().collect();
        if !cellule_valide(&cellule) {
            return None;
        }
        if partie == 0 {
            if !feuille.is_empty() {
                sortie.push_str(&feuille);
                sortie.push('!');
            }
            feuille_gardee = feuille;
        } else if feuille != feuille_gardee && !feuille.is_empty() {
            return None;
        }
        sortie.push_str(&cellule);
        if i >= c.len() {
            return Some(sortie);
        }
        sortie.push(':');
        i += 1;
    }
    None
}

/// `A1`, `$A$1`.
fn cellule_valide(s: &str) -> bool {
    let s: Vec<char> = s.chars().filter(|&x| x != '$').collect();
    let lettres = s.iter().take_while(|x| x.is_ascii_uppercase()).count();
    lettres > 0 && lettres < s.len() && s[lettres..].iter().all(char::is_ascii_digit)
}

/// Une formule Excel en OpenFormula.
pub fn xlsx_vers_of(xlsx: &str) -> String {
    let corps = xlsx.strip_prefix('=').unwrap_or(xlsx);
    let c: Vec<char> = corps.chars().collect();
    let mut sortie = String::from("of:=");
    let mut i = 0;
    while i < c.len() {
        let x = c[i];
        if x == '"' {
            let mut tmp = String::new();
            match copier_texte(&c, i, &mut tmp) {
                Some(f) => {
                    sortie.push_str(&tmp);
                    i = f;
                }
                None => {
                    sortie.extend(&c[i..]);
                    break;
                }
            }
        } else if x == ',' {
            sortie.push(';');
            i += 1;
        } else if x == '\'' || x.is_alphanumeric() || x == '_' || x == '$' {
            i = jeton_xlsx(&c, i, &mut sortie);
        } else {
            sortie.push(x);
            i += 1;
        }
    }
    sortie
}

/// Lit le jeton qui commence en `i` : une référence devient `[...]`, le reste est copié.
fn jeton_xlsx(c: &[char], debut: usize, sortie: &mut String) -> usize {
    let mut i = debut;
    let mut feuille = String::new();
    if c[i] == '\'' {
        let mut j = i + 1;
        loop {
            match c.get(j) {
                None => {
                    sortie.extend(&c[debut..]);
                    return c.len();
                }
                Some('\'') if c.get(j + 1) == Some(&'\'') => j += 2,
                Some('\'') => break,
                Some(_) => j += 1,
            }
        }
        if c.get(j + 1) != Some(&'!') {
            sortie.extend(&c[debut..=j]);
            return j + 1;
        }
        feuille = c[i..=j].iter().collect();
        i = j + 2;
    } else {
        let mot = mot_xlsx(c, i);
        if c.get(mot) == Some(&'!') {
            feuille = c[i..mot].iter().collect();
            i = mot + 1;
        }
    }
    let fin = mot_xlsx(c, i);
    let mot: String = c[i..fin].iter().collect();
    if cellule_valide(&mot) && c.get(fin) != Some(&'(') {
        let mut ref_of = String::from("[");
        if !feuille.is_empty() {
            ref_of.push('$');
            ref_of.push_str(&feuille);
        }
        ref_of.push('.');
        ref_of.push_str(&mot);
        let mut suite = fin;
        if c.get(fin) == Some(&':') {
            let f2 = mot_xlsx(c, fin + 1);
            let m2: String = c[fin + 1..f2].iter().collect();
            if cellule_valide(&m2) {
                ref_of.push_str(":.");
                ref_of.push_str(&m2);
                suite = f2;
            }
        }
        ref_of.push(']');
        sortie.push_str(&ref_of);
        return suite;
    }
    sortie.extend(&c[debut..fin.max(debut + 1)]);
    fin.max(debut + 1)
}

fn mot_xlsx(c: &[char], mut i: usize) -> usize {
    while c
        .get(i)
        .is_some_and(|x| x.is_alphanumeric() || *x == '_' || *x == '$')
    {
        i += 1;
    }
    i
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAIRES: [(&str, &str); 11] = [
        ("of:=SUM([.B2:.B3])", "=SUM(B2:B3)"),
        ("of:=[$Notes.A1]*2", "=Notes!A1*2"),
        ("of:=[$'Mes notes'.A1]+1", "='Mes notes'!A1+1"),
        ("of:=[.$A$1]+[.B2]", "=$A$1+B2"),
        ("of:=SUM([$Notes.A1:.B2])", "=SUM(Notes!A1:B2)"),
        ("of:=SUM([$'Mes notes'.A1:.B2])", "=SUM('Mes notes'!A1:B2)"),
        (
            "of:=IF([.A1]>1;\"a;b [.A1]\";\"\"\"x\"\"\")",
            "=IF(A1>1,\"a;b [.A1]\",\"\"\"x\"\"\")",
        ),
        ("of:=ROUND(3.14159;2)", "=ROUND(3.14159,2)"),
        ("of:=LOG10([.A1])", "=LOG10(A1)"),
        ("of:=[$'2024'.A1]+[$'Q1'.B2]", "='2024'!A1+'Q1'!B2"),
        ("of:=[$'Q1'.A1:.B2]", "='Q1'!A1:B2"),
    ];

    #[test]
    fn req263_ac3_of_vers_xlsx() {
        for (of, xlsx) in PAIRES {
            assert_eq!(of_vers_xlsx(of).as_deref(), Some(xlsx), "{of}");
        }
    }

    #[test]
    fn req263_ac3_xlsx_vers_of() {
        for (of, xlsx) in PAIRES {
            // Le texte entre guillemets garde ses `;` et ses crochets : seule la forme d'origine compte.
            assert_eq!(xlsx_vers_of(xlsx), of, "{xlsx}");
        }
    }

    #[test]
    fn req263_ac3_formule_non_lue_gardee_telle_quelle() {
        assert_eq!(of_vers_xlsx_ou_brut("of:=SUM([.B2"), "=SUM([.B2");
        assert_eq!(of_vers_xlsx_ou_brut("of:=SUM([.B2:.B3])"), "=SUM(B2:B3)");
    }

    #[test]
    fn req263_ac3_formule_non_lue() {
        assert_eq!(of_vers_xlsx("of:=SUM([.B2"), None);
        assert_eq!(of_vers_xlsx("oooc:=SUM([.B2])"), None);
        assert_eq!(of_vers_xlsx("of:=[.#REF!]"), None);
        assert_eq!(of_vers_xlsx("of:=\"ouvert"), None);
    }
}
