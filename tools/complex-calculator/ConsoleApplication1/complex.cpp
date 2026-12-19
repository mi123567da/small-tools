#include "complex.h"
#include <iostream>
#include <sstream>
#include <iomanip>
#include <cmath>
#include <stdexcept>
#include <cctype>
#include <cstdlib>
#include <cerrno>
#include <string_view>
#include <utility>
#include <limits>
using namespace std;

// 检查运算结果，避免把溢出产生的无穷大作为正确答案。
static Complex checked(Complex z) {
    if (!isfinite(z.real) || !isfinite(z.imag))
        throw runtime_error("计算结果超出范围，请减小数值。");
    return z;
}
Complex createComplex(double r, double i) { return checked({r, i}); }
double realPart(Complex z) { return z.real; }
double imagPart(Complex z) { return z.imag; }
Complex addComplex(Complex a, Complex b) {
    return checked({a.real + b.real, a.imag + b.imag});
}
Complex subtractComplex(Complex a, Complex b) {
    return checked({a.real - b.real, a.imag - b.imag});
}
Complex multiplyComplex(Complex a, Complex b) {
    return checked({a.real*b.real-a.imag*b.imag,
                    a.real*b.imag+a.imag*b.real});
}
Complex divideComplex(Complex a, Complex b) {
    if (b.real == 0 && b.imag == 0)
        throw runtime_error("除数不能为零，请检查分母。");
    // 必要时分子、分母同乘 -i，使分母实部的绝对值较大。
    if (abs(b.imag) > abs(b.real)) {
        a = {a.imag, -a.real};
        b = {b.imag, -b.real};
    }
    if (b.imag == 0) return checked({a.real / b.real, a.imag / b.real});
    const double t = b.imag / b.real;
    double den = 1 + t * t;

    // 预留加法的空间，避免大数在除以 den 之前溢出。
    const double halfMax = numeric_limits<double>::max() / 2;
    const double limit = abs(b.real) < 1 ? halfMax * abs(b.real) : halfMax;
    if (abs(a.real) > limit || abs(a.imag) > limit) {
        a.real /= 4;
        a.imag /= 4;
        den /= 4;
    }
    const double r = a.real / b.real, i = a.imag / b.real;
    return checked({(r + i * t) / den, (i - r * t) / den});
}
string formatComplex(Complex z) {
    double r=z.real==0?0:z.real, i=z.imag==0?0:z.imag;
    ostringstream out; out << setprecision(12);
    if (i==0) out << r;
    else {
        if (r!=0) out << r << (i>=0?"+":"");
        if (i==-1) out << "-";
        else if (i!=1) out << i;
        out << "i";
    }
    return out.str();
}
void printComplex(Complex z) { cout << formatComplex(z); }

// 每个可识别的全角字符替换为一个半角字符，保留原式中字符的位置。
string normalizeInput(const string& text) {
    static constexpr pair<string_view, char> symbols[] = {
        {"０", '0'}, {"１", '1'}, {"２", '2'}, {"３", '3'}, {"４", '4'},
        {"５", '5'}, {"６", '6'}, {"７", '7'}, {"８", '8'}, {"９", '9'},
        {"＋", '+'}, {"－", '-'}, {"−", '-'}, {"＊", '*'}, {"×", '*'},
        {"／", '/'}, {"÷", '/'}, {"（", '('}, {"）", ')'}, {"．", '.'},
        {"ｉ", 'i'}, {"Ｉ", 'i'}, {"ｅ", 'e'}, {"Ｅ", 'E'}, {"，", ','}, {"　", ' '}
    };
    string result;
    for (size_t pos = 0; pos < text.size();) {
        char c = text[pos];
        size_t width = 1;
        if (static_cast<unsigned char>(c) >= 128) {
            for (auto [symbol, replacement] : symbols) {
                if (text.compare(pos, symbol.size(), symbol) == 0) {
                    c = replacement;
                    width = symbol.size();
                    break;
                }
            }
        }
        result += c == 'I' ? 'i' : c;
        pos += width;
    }
    return result;
}

// 递归下降：表达式、项、因子分别处理加减、乘除和括号。
class Parser {
    string s;
    size_t pos = 0;
    unsigned depth = 0;

    char peek() {
        while (pos < s.size() && isspace(static_cast<unsigned char>(s[pos]))) ++pos;
        return s[pos]; // 到达末尾时为 '\0'
    }
    bool take(char c) {
        if (peek() != c) return false;
        ++pos;
        return true;
    }
    [[noreturn]] void error(const string& message) const {
        throw runtime_error("第 " + to_string(pos + 1) + " 个字符处" + message);
    }
    Complex expr() {
        Complex v = term();
        for (;;) {
            if (take('+')) v = addComplex(v, term());
            else if (take('-')) v = subtractComplex(v, term());
            else break;
        }
        char next = peek();
        if (pos != s.size() && next != ')') {
            if (next == '(' || next == 'i' || isdigit(static_cast<unsigned char>(next)))
                error("缺少运算符。乘法请写 *，如 2*(1+i)。");
            error("有无法识别的字符。");
        }
        return v;
    }
    Complex term() {
        Complex v = factor();
        for (;;) {
            if (take('*')) v = multiplyComplex(v, factor());
            else if (take('/')) v = divideComplex(v, factor());
            else return v;
        }
    }
    Complex factor() {
        // 连续正负号不占用额外的递归栈。
        bool negative = false;
        while (peek() == '+' || peek() == '-') {
            if (s[pos++] == '-') negative = !negative;
        }
        Complex v = primary();
        return negative ? subtractComplex({}, v) : v;
    }
    Complex primary() {
        if (take('(')) {
            const size_t opening = pos;
            if (++depth > 64) throw runtime_error("括号嵌套过深，最多允许 64 层。");
            if (peek() == ')') error("的括号内缺少算式。");
            Complex v = expr();
            if (!take(')'))
                throw runtime_error("缺少右括号 )，请检查第 " + to_string(opening) + " 个字符处的左括号。");
            --depth;
            return v;
        }
        if (take('i')) return {0, 1};
        if (pos == s.size()) throw runtime_error("算式没有写完，请补上数字、i 或括号内的算式。");
        if (s[pos] == ')' && depth == 0) error("多了右括号 )。");
        if (!isdigit(static_cast<unsigned char>(s[pos])) && s[pos] != '.')
            error("需要数字、i 或左括号 (。");
        if (s[pos] == '0' && (s[pos + 1] == 'x' || s[pos + 1] == 'X'))
            error("请使用十进制数字。");

        const char* begin = s.c_str() + pos;
        char* end = nullptr;
        errno = 0;
        double v = strtod(begin, &end);
        if (end == begin) error("的小数缺少数字。");
        if ((errno == ERANGE && v == 0) || !isfinite(v)) error("的数值超出范围。");
        pos += static_cast<size_t>(end - begin);
        if (s[pos] == '.') error("多了小数点。");
        if (s[pos] == 'e' || s[pos] == 'E') error("的指数格式有误，例如 1e-3。");
        if (take('i')) return {0, v};
        return {v, 0};
    }

public:
    explicit Parser(const string& text) : s(normalizeInput(text)) {}
    Complex run() {
        if (s.size() > MaxExpressionLength)
            throw runtime_error("算式太长，最多允许 " + to_string(MaxExpressionLength) + " 个字符。");
        peek();
        if (pos == s.size()) throw runtime_error("请输入算式，例如 (1+2i)*(3-4i)。");
        Complex v = expr();
        if (pos != s.size()) error("多了右括号 )。");
        return v;
    }
};

Complex calculate(const string& expression) {
    return Parser(expression).run();
}
