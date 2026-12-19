#pragma once
#include <cstddef>
#include <string>

inline constexpr std::size_t MaxExpressionLength = 1024;
// 控制台和窗口共用同一套输入规则。
std::string normalizeInput(const std::string& text);

// 复数 ADT：real 是实部，imag 是虚部系数。
struct Complex {
    double real = 0;
    double imag = 0;
};

Complex createComplex(double real, double imag);
double realPart(Complex z);
double imagPart(Complex z);
Complex addComplex(Complex a, Complex b);
Complex subtractComplex(Complex a, Complex b);
Complex multiplyComplex(Complex a, Complex b);
// 除数为零或结果超出 double 范围时抛出异常。
Complex divideComplex(Complex a, Complex b);
std::string formatComplex(Complex z);
void printComplex(Complex z);
// 支持 + - * /、括号、一元正负号、i 和科学计数法。
Complex calculate(const std::string& expression);
int desktopCalculator();
